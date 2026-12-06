/**
 * Manual billing — optional module (`paymentsConfig.manualBilling`).
 *
 * A system admin assigns a plan to a user or an organization without a
 * payment provider: partners, internal accounts, sales deals. The plan is
 * an ordinary subscription `Purchase` with `provider: "manual"`:
 * - unlimited: `ACTIVE`, `currentPeriodEnd: null`;
 * - timed: `SCHEDULED_CANCEL`, `currentPeriodEnd` = the end — access ends
 *   by itself (no cron, no renewal event);
 * - removed: `CANCELED`, `currentPeriodEnd` = the removal time.
 * It merges with every other plan the owner holds (most generous value
 * per key, `./merge`); its credits are granted lazily on a rolling period
 * (`ensurePlanCredits`). It never supersedes or is superseded by a
 * provider purchase.
 *
 * Who did it and why lives in `Purchase.metadata.manual`; the change
 * history in the admin audit log (API layer). Server-only.
 */

import { randomUUID } from "node:crypto";
import {
	createExclusiveSubscriptionPurchase,
	getPurchaseById,
	getPurchasesForOwnerByProvider,
	type PurchaseOwner,
	updatePurchase,
} from "@fuutu/db";
import { dispatchEvent } from "@fuutu/webhooks";
import { isAddonPlan } from "./billing-policy";
import {
	MANUAL_PROVIDER_ID,
	manualPriceId,
	PLANS,
	type PlanId,
	paymentsConfig,
	planIdOfManualPrice,
} from "./config";
import { isAccessGating } from "./credit-sources";
import { notifyPurchaseChanged } from "./extensions";
import { isFreePlan } from "./merge";
import { isPlanAssignableTo } from "./plans";

/** Longest a timed manual plan may run from now (10 years). */
const MAX_TERM_MS = 10 * 366 * 24 * 60 * 60 * 1000;

export type ManualBillingErrorCode =
	| "disabled"
	| "unknown_plan"
	| "not_assignable"
	| "ends_in_past"
	| "term_too_long"
	| "already_assigned"
	| "not_found"
	| "ended";

/** A refused manual billing change — the API layer maps the code to a status. */
export class ManualBillingError extends Error {
	constructor(
		readonly code: ManualBillingErrorCode,
		message: string,
	) {
		super(message);
		this.name = "ManualBillingError";
	}
}

/** Who assigned a manual plan and why — `Purchase.metadata.manual`. */
export type ManualPlanMetadata = {
	assignedById: string;
	assignedAt: string;
	reason: string;
	/** Shown to the customer; the reason is internal. */
	customerNote: string | null;
	lastChangedById?: string;
	lastChangedAt?: string;
	lastReason?: string;
};

/** A manual plan as the API returns it. */
export type ManualPlan = {
	purchaseId: string;
	owner: PurchaseOwner;
	planId: PlanId | null;
	status: string;
	/** null: unlimited (while active) */
	endsAt: Date | null;
	active: boolean;
	createdAt: Date;
	metadata: ManualPlanMetadata | null;
};

/**
 * What a change did, as typed values for the audit log
 * (`admin.billing.plan_*`). `term` names the end-date change.
 */
export type ManualPlanChange = {
	kind: "assign" | "change" | "remove";
	/** null on the audit row written before an assignment creates it. */
	purchaseId: string | null;
	planId: { from: PlanId | null; to: PlanId | null };
	endsAt: { from: string | null; to: string | null };
	term:
		| "extend"
		| "shorten"
		| "to_unlimited"
		| "to_limited"
		| "unchanged"
		| null;
	customerNoteChanged: boolean;
};

export function isManualBillingEnabled(): boolean {
	return paymentsConfig.manualBilling.enabled;
}

function assertEnabled(): void {
	if (!isManualBillingEnabled()) {
		throw new ManualBillingError("disabled", "Manual billing is off");
	}
}

type PurchaseRow = NonNullable<Awaited<ReturnType<typeof getPurchaseById>>>;

const ownerKind = (owner: PurchaseOwner) =>
	"organizationId" in owner ? "organization" : "user";

const ownerOf = (row: PurchaseRow): PurchaseOwner =>
	row.organizationId
		? { organizationId: row.organizationId }
		: { userId: row.userId ?? "" };

function metadataOf(row: PurchaseRow): ManualPlanMetadata | null {
	const meta = row.metadata;
	if (!meta || typeof meta !== "object" || Array.isArray(meta)) return null;
	const manual = (meta as Record<string, unknown>).manual;
	return manual && typeof manual === "object"
		? (manual as ManualPlanMetadata)
		: null;
}

function toManualPlan(row: PurchaseRow, now: Date): ManualPlan {
	return {
		purchaseId: row.id,
		owner: ownerOf(row),
		planId: planIdOfManualPrice(row.priceId),
		status: row.status,
		endsAt: row.currentPeriodEnd,
		active: isAccessGating(row, now),
		createdAt: row.createdAt,
		metadata: metadataOf(row),
	};
}

/**
 * The plans support can assign by hand to this owner: no add-ons (they
 * stack on a plan) and not the free plan (every owner has it already).
 */
export function assignableManualPlans(owner: PurchaseOwner): PlanId[] {
	return (Object.keys(PLANS) as PlanId[]).filter(
		(planId) =>
			!isAddonPlan(planId) &&
			!isFreePlan(planId) &&
			isPlanAssignableTo(planId, ownerKind(owner)),
	);
}

function assertPlan(planId: string, owner: PurchaseOwner): PlanId {
	if (
		!Object.hasOwn(PLANS, planId) ||
		isAddonPlan(planId as PlanId) ||
		isFreePlan(planId as PlanId)
	) {
		throw new ManualBillingError("unknown_plan", "Unknown plan");
	}
	if (!isPlanAssignableTo(planId as PlanId, ownerKind(owner))) {
		throw new ManualBillingError(
			"not_assignable",
			"The plan cannot be assigned to this kind of owner",
		);
	}
	return planId as PlanId;
}

function assertEnd(endsAt: Date | null, now: Date): void {
	if (endsAt === null) return;
	if (endsAt.getTime() <= now.getTime()) {
		throw new ManualBillingError(
			"ends_in_past",
			"The end must be in the future",
		);
	}
	if (endsAt.getTime() - now.getTime() > MAX_TERM_MS) {
		throw new ManualBillingError("term_too_long", "The term is too long");
	}
}

function termChange(
	from: Date | null,
	to: Date | null,
): ManualPlanChange["term"] {
	if (from === null && to === null) return "unchanged";
	if (from === null) return "to_limited";
	if (to === null) return "to_unlimited";
	if (to.getTime() === from.getTime()) return "unchanged";
	return to > from ? "extend" : "shorten";
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

type PlanState = { planId: PlanId | null; endsAt: Date | null };

/**
 * Pure: the typed audit values of a manual plan change — known before it
 * runs, so the audit row can be written first.
 */
export function describeManualPlanChange(input: {
	kind: ManualPlanChange["kind"];
	purchaseId: string | null;
	before: PlanState | null;
	after: PlanState | null;
	customerNoteChanged?: boolean;
}): ManualPlanChange {
	const { kind, before, after } = input;
	return {
		kind,
		purchaseId: input.purchaseId,
		planId: { from: before?.planId ?? null, to: after?.planId ?? null },
		endsAt: {
			from: iso(before?.endsAt ?? null),
			to: iso(after?.endsAt ?? null),
		},
		term:
			kind === "change" && before && after
				? termChange(before.endsAt, after.endsAt)
				: null,
		customerNoteChanged: input.customerNoteChanged ?? false,
	};
}

async function emit(
	event:
		| "subscription.created"
		| "subscription.updated"
		| "subscription.canceled",
	row: PurchaseRow,
): Promise<void> {
	try {
		await dispatchEvent({
			event,
			organizationId: row.organizationId ?? undefined,
			userId: row.organizationId ? undefined : (row.userId ?? undefined),
			payload: {
				purchaseId: row.id,
				subscriptionId: row.subscriptionId,
				planId: planIdOfManualPrice(row.priceId),
				status: row.status,
				currentPeriodEnd: iso(row.currentPeriodEnd),
				provider: MANUAL_PROVIDER_ID,
			},
		});
	} catch {
		// Outgoing webhooks are best effort (as in the provider sync).
	}
}

/** The owner's manual plans (active and ended), newest first. */
export async function listManualPlans(
	owner: PurchaseOwner,
	now = new Date(),
): Promise<ManualPlan[]> {
	const rows = await getPurchasesForOwnerByProvider(owner, MANUAL_PROVIDER_ID);
	return rows
		.filter((row) => row.type === "SUBSCRIPTION")
		.map((row) => toManualPlan(row, now));
}

/** One manual plan by purchase id; null for any other purchase. */
export async function getManualPlan(
	purchaseId: string,
	now = new Date(),
): Promise<ManualPlan | null> {
	const row = await getPurchaseById(purchaseId);
	if (!row || row.provider !== MANUAL_PROVIDER_ID) return null;
	return toManualPlan(row, now);
}

/**
 * Assign a plan to an owner. One active manual plan per owner — change
 * the existing one instead of stacking a second.
 */
export async function assignManualPlan(input: {
	owner: PurchaseOwner;
	planId: string;
	/** null: unlimited */
	endsAt: Date | null;
	assignedById: string;
	reason: string;
	customerNote?: string | null;
	now?: Date;
}): Promise<{ plan: ManualPlan; change: ManualPlanChange }> {
	assertEnabled();
	const now = input.now ?? new Date();
	const planId = assertPlan(input.planId, input.owner);
	assertEnd(input.endsAt, now);
	const existing = await listManualPlans(input.owner, now);
	if (existing.some((p) => p.active)) {
		throw new ManualBillingError(
			"already_assigned",
			"The owner already has a manual plan — change it instead",
		);
	}
	const metadata: ManualPlanMetadata = {
		assignedById: input.assignedById,
		assignedAt: now.toISOString(),
		reason: input.reason,
		customerNote: input.customerNote ?? null,
	};
	// One manual plan per owner — also against a parallel assign.
	const row = await createExclusiveSubscriptionPurchase(
		{
			type: "SUBSCRIPTION",
			status: input.endsAt ? "SCHEDULED_CANCEL" : "ACTIVE",
			provider: MANUAL_PROVIDER_ID,
			priceId: manualPriceId(planId),
			productId: null,
			subscriptionId: `manual_${randomUUID()}`,
			quantity: 1,
			currentPeriodEnd: input.endsAt,
			...input.owner,
			metadata: { manual: metadata },
		},
		now,
	);
	if (!row) {
		throw new ManualBillingError(
			"already_assigned",
			"The owner already has a manual plan — change it instead",
		);
	}
	await emit("subscription.created", row);
	await notifyPurchaseChanged(row.userId, row.organizationId);
	return {
		plan: toManualPlan(row, now),
		change: describeManualPlanChange({
			kind: "assign",
			purchaseId: row.id,
			before: null,
			after: { planId, endsAt: input.endsAt },
			customerNoteChanged: Boolean(input.customerNote),
		}),
	};
}

async function loadActive(purchaseId: string, now: Date) {
	const row = await getPurchaseById(purchaseId);
	if (!row || row.provider !== MANUAL_PROVIDER_ID) {
		throw new ManualBillingError("not_found", "Manual plan not found");
	}
	if (!isAccessGating(row, now)) {
		throw new ManualBillingError("ended", "The manual plan has ended");
	}
	return row;
}

/**
 * Change an active manual plan: its plan, its end (extend, shorten,
 * limited ↔ unlimited) or the note shown to the customer.
 */
export async function updateManualPlan(input: {
	purchaseId: string;
	planId?: string;
	/** undefined: keep; null: unlimited */
	endsAt?: Date | null;
	customerNote?: string | null;
	changedById: string;
	reason: string;
	now?: Date;
}): Promise<{ plan: ManualPlan; change: ManualPlanChange }> {
	assertEnabled();
	const now = input.now ?? new Date();
	const row = await loadActive(input.purchaseId, now);
	const owner = ownerOf(row);
	const fromPlan = planIdOfManualPrice(row.priceId);
	const toPlan =
		input.planId === undefined ? fromPlan : assertPlan(input.planId, owner);
	const fromEnd = row.currentPeriodEnd;
	const toEnd = input.endsAt === undefined ? fromEnd : input.endsAt;
	if (input.endsAt !== undefined) assertEnd(input.endsAt, now);
	const meta = metadataOf(row);
	const noteChanged =
		input.customerNote !== undefined &&
		(input.customerNote ?? null) !== (meta?.customerNote ?? null);
	const updated = await updatePurchase({
		id: row.id,
		...(toPlan && { priceId: manualPriceId(toPlan) }),
		status: toEnd ? "SCHEDULED_CANCEL" : "ACTIVE",
		currentPeriodEnd: toEnd,
		metadata: {
			manual: {
				...(meta ?? {
					assignedById: input.changedById,
					assignedAt: row.createdAt.toISOString(),
					reason: input.reason,
					customerNote: null,
				}),
				...(input.customerNote !== undefined && {
					customerNote: input.customerNote,
				}),
				lastChangedById: input.changedById,
				lastChangedAt: now.toISOString(),
				lastReason: input.reason,
			} satisfies ManualPlanMetadata,
		},
	});
	await emit("subscription.updated", updated);
	await notifyPurchaseChanged(updated.userId, updated.organizationId);
	return {
		plan: toManualPlan(updated, now),
		change: describeManualPlanChange({
			kind: "change",
			purchaseId: row.id,
			before: { planId: fromPlan, endsAt: fromEnd },
			after: { planId: toPlan, endsAt: toEnd },
			customerNoteChanged: noteChanged,
		}),
	};
}

/** End an active manual plan now. */
export async function removeManualPlan(input: {
	purchaseId: string;
	removedById: string;
	reason: string;
	now?: Date;
}): Promise<{ plan: ManualPlan; change: ManualPlanChange }> {
	assertEnabled();
	const now = input.now ?? new Date();
	const row = await loadActive(input.purchaseId, now);
	const meta = metadataOf(row);
	const updated = await updatePurchase({
		id: row.id,
		status: "CANCELED",
		currentPeriodEnd: now,
		metadata: {
			manual: {
				...(meta ?? {
					assignedById: input.removedById,
					assignedAt: row.createdAt.toISOString(),
					reason: input.reason,
					customerNote: null,
				}),
				lastChangedById: input.removedById,
				lastChangedAt: now.toISOString(),
				lastReason: input.reason,
			} satisfies ManualPlanMetadata,
		},
	});
	await emit("subscription.canceled", updated);
	await notifyPurchaseChanged(updated.userId, updated.organizationId);
	const planId = planIdOfManualPrice(row.priceId);
	return {
		plan: toManualPlan(updated, now),
		change: describeManualPlanChange({
			kind: "remove",
			purchaseId: row.id,
			before: { planId, endsAt: row.currentPeriodEnd },
			after: { planId: null, endsAt: now },
		}),
	};
}
