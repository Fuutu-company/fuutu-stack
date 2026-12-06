import { getOrganizationById } from "@fuutu/db";
import { createLogger } from "@fuutu/logs";
import { ensurePlanCredits, type PlanCreditsOwner } from "@fuutu/payments";
import {
	MANUAL_PROVIDER_ID,
	type PlanId,
	planIdOfManualPrice,
} from "@fuutu/payments/config";
import { getPlanIdForProductId } from "@fuutu/payments/config.server";
import { type DispatchEventInput, dispatchEvent } from "@fuutu/webhooks";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { adminIdSchema } from "../shared";

const log = createLogger({ scope: "api:admin" });

export const organizationIdSchema = adminIdSchema;

/** Org member roles support may assign. */
export const orgRoleSchema = z.enum(["owner", "admin", "member"]);

/** The organization an admin acts on (404 when unknown). */
export async function loadTargetOrganization(organizationId: string) {
	const org = await getOrganizationById(organizationId);
	if (!org) {
		throw new ORPCError("NOT_FOUND", { message: "Organization not found" });
	}
	return { id: org.id, name: org.name, slug: org.slug };
}

/**
 * The plan a purchase's product maps to — `null` for top-ups and unknown
 * products. A plan support assigned by hand (`provider: "manual"`) has no
 * product; its price id names the plan.
 */
export function withPlanId<
	T extends { priceId: string; productId: string | null; provider?: string },
>(purchase: T): T & { planId: PlanId | null } {
	return {
		...purchase,
		planId:
			purchase.provider === MANUAL_PROVIDER_ID
				? planIdOfManualPrice(purchase.priceId)
				: (getPlanIdForProductId(purchase.productId ?? purchase.priceId) ??
					null),
	};
}

/**
 * A purchase as support sees it: its plan, and a timed subscription whose
 * end has passed as `EXPIRED` — nothing renews it (a manual plan has no
 * cron, a provider one no grace), but the row keeps `SCHEDULED_CANCEL`.
 */
export function toAdminPurchase<
	T extends {
		priceId: string;
		productId: string | null;
		provider?: string;
		status: string;
		currentPeriodEnd: Date | null;
	},
>(purchase: T, now: Date = new Date()): T & { planId: PlanId | null } {
	const ended =
		purchase.status === "SCHEDULED_CANCEL" &&
		purchase.currentPeriodEnd !== null &&
		purchase.currentPeriodEnd <= now;
	return withPlanId(ended ? { ...purchase, status: "EXPIRED" } : purchase);
}

/**
 * The credit balances support sees for an owner (organization or user),
 * as the customer's own balance read: plan credits are granted lazily
 * (manual, lifetime and free plans have no webhook), so a due period is
 * granted before `read` runs — else the table shows the plan held before.
 * Each balance carries `unlimited` when a held plan grants that meter
 * without a cap: a row granted earlier (the free plan's documents) is no
 * cap once a plan lifts it (QA N2). A failed grant never fails the admin
 * read; no meter is marked then.
 */
export async function readAdminCreditBalances<
	T extends { creditBalances: { meterKey: string }[] },
>(
	owner: PlanCreditsOwner,
	read: () => Promise<T | null>,
): Promise<
	| (Omit<T, "creditBalances"> & {
			creditBalances: (T["creditBalances"][number] & { unlimited: boolean })[];
	  })
	| null
> {
	let unlimitedMeters: string[] = [];
	try {
		({ unlimitedMeters } = await ensurePlanCredits(owner));
	} catch (err) {
		log.warn("plan credits not granted before the admin read", { err });
	}
	const detail = await read();
	if (!detail) return null;
	return {
		...detail,
		creditBalances: detail.creditBalances.map((c) => ({
			...c,
			unlimited: unlimitedMeters.includes(c.meterKey),
		})),
	};
}

/**
 * The outgoing webhook the regular organization procedure sends for the
 * same change. Best effort, as there: a failed dispatch never fails the
 * support action. No `userId` — customers' endpoints are not told which
 * support admin acted.
 */
export async function dispatchOrganizationEvent(
	input: Pick<DispatchEventInput, "event" | "organizationId" | "payload">,
): Promise<void> {
	try {
		await dispatchEvent(input);
	} catch (err) {
		log.warn("webhook dispatch failed", { err });
	}
}

export const memberNotFound = () =>
	new ORPCError("NOT_FOUND", { message: "Member not found" });

export const invitationNotFound = () =>
	new ORPCError("NOT_FOUND", { message: "Invitation not found" });
