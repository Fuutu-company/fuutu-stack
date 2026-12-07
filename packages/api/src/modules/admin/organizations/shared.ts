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

export const orgRoleSchema = z.enum(["owner", "admin", "member"]);

/** 404 when unknown. */
export async function loadTargetOrganization(organizationId: string) {
	const org = await getOrganizationById(organizationId);
	if (!org) {
		throw new ORPCError("NOT_FOUND", { message: "Organization not found" });
	}
	return { id: org.id, name: org.name, slug: org.slug };
}

/** The purchase's plan (`null` for top-ups); a manual plan's price id names the plan. */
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

/** A purchase as support sees it: a timed subscription past its end shows as `EXPIRED`. */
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
 * An owner's credit balances as the customer sees them: a due plan period is granted first (no webhook
 * does it for manual, lifetime and free plans). A failed grant never fails the read.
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

/** Best-effort org webhook; no `userId`, so customers' endpoints never learn which admin acted. */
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
