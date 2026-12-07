import {
	getOrganizationSeatSubscriptions,
	getPurchasesByOrganizationId,
} from "@fuutu/db";
import { createLogger } from "@fuutu/logs";
import { getPlanSubscription } from "./billing-policy";
import { PLANS, paymentsConfig } from "./config";
import { getPlanIdForProductId } from "./config.server";
import { resolvePaymentProvider, resolvePaymentProviderById } from "./resolve";
import {
	isSeatAware,
	type PaymentProvider,
	type PurchaseStatusLiteral,
} from "./types";

const log = createLogger({ scope: "payments:seats" });

/**
 * Set the org's plan subscription quantity to its member count. Called from the
 * organization hooks; a no-op when the provider owns seat sync or isn't seat-aware,
 * the subscription belongs to another provider, or the plan isn't `seatBased`.
 */
export async function updateSeatsInOrganizationSubscription(
	organizationId: string,
	seats: number,
): Promise<void> {
	const provider = resolvePaymentProvider();

	if (provider.ownsSeatSync) {
		log.debug("skip seats sync — provider owns it", {
			provider: provider.id,
			organizationId,
			seats,
		});
		return;
	}

	if (!isSeatAware(provider)) {
		log.debug("skip seats sync — provider is not seat-aware", {
			provider: provider.id,
			organizationId,
		});
		return;
	}

	// An add-on (`Plan.addonOf`) keeps its own quantity.
	const subscription = await getPlanSubscription({ organizationId });
	if (!subscription?.subscriptionId) {
		log.info("no active subscription — skipping seat sync", {
			organizationId,
			seats,
		});
		return;
	}

	if (subscription.provider !== provider.id) {
		log.warn("skip seats sync — subscription belongs to another provider", {
			provider: provider.id,
			subscriptionProvider: subscription.provider,
			organizationId,
		});
		return;
	}

	// A flat-priced or unmapped plan keeps its quantity.
	const planId = getPlanIdForProductId(
		subscription.productId ?? subscription.priceId,
	);
	const seatBased = planId ? PLANS[planId].seatBased === true : false;
	if (!seatBased) {
		log.debug("skip seats sync — plan is not seat-based", {
			organizationId,
			planId: planId ?? null,
		});
		return;
	}

	// A member count of 0 can arrive transiently (last member mid-removal).
	if (seats < 1) {
		log.warn("resolved seat count < 1 — skipping provider seat sync", {
			organizationId,
			subscriptionId: subscription.subscriptionId,
			seats,
		});
		return;
	}

	await provider.setSubscriptionSeats({
		subscriptionId: subscription.subscriptionId,
		seats,
	});
	log.info("seats synced", { organizationId, seats });
}

export type SeatReconcileResult = {
	checked: number;
	synced: number;
	/** Logged per organization, retried next run. */
	failed: number;
};

/**
 * Daily safety net (`seat-reconcile` cron): re-sync seat-based subscriptions
 * whose billed seats differ from the member count. Failures are logged and counted.
 */
export async function reconcileOrganizationSeats(): Promise<SeatReconcileResult> {
	const result: SeatReconcileResult = { checked: 0, synced: 0, failed: 0 };
	if (paymentsConfig.seatSync === "none") return result;
	const subscriptions = await getOrganizationSeatSubscriptions();
	for (const sub of subscriptions) {
		const planId = getPlanIdForProductId(sub.productId ?? sub.priceId);
		if (!planId || PLANS[planId].seatBased !== true) continue;
		result.checked++;
		if (sub.memberCount === sub.quantity) continue;
		try {
			await updateSeatsInOrganizationSubscription(
				sub.organizationId,
				sub.memberCount,
			);
			result.synced++;
		} catch (err) {
			result.failed++;
			log.error("seat reconcile failed — billed seats differ from members", {
				organizationId: sub.organizationId,
				subscriptionId: sub.subscriptionId,
				billedSeats: sub.quantity,
				members: sub.memberCount,
				err: String(err),
			});
		}
	}
	return result;
}

/**
 * Cancel the org's subscriptions before it is deleted, so no paid seats dangle.
 * The Purchase rows cascade with the organization.
 */
export async function cancelAllSubscriptionsForOrganization(
	organizationId: string,
): Promise<void> {
	const purchases = await getPurchasesByOrganizationId(organizationId);
	for (const p of purchases) {
		if (p.type !== "SUBSCRIPTION" || !p.subscriptionId) continue;
		if (p.status !== "ACTIVE" && p.status !== "TRIALING") continue;
		// The purchase's own provider: after a switch the active one gets a foreign id.
		const provider = resolvePaymentProviderById(p.provider);
		if (!provider) {
			log.warn(
				"subscription's provider is not available — cancel it manually at that provider",
				{
					organizationId,
					subscriptionId: p.subscriptionId,
					subscriptionProvider: p.provider,
				},
			);
			continue;
		}
		try {
			await provider.cancelSubscription(p.subscriptionId, {
				mode: "immediate",
			});
		} catch (err) {
			log.error("cancelSubscription failed", {
				organizationId,
				subscriptionId: p.subscriptionId,
				err: String(err),
			});
		}
	}
}

/**
 * Statuses a strict cancel must end because they can still charge (PAST_DUE
 * retries, PAUSED resumes, INCOMPLETE can still collect).
 */
export const CHARGEABLE_SUBSCRIPTION_STATUSES: readonly PurchaseStatusLiteral[] =
	["ACTIVE", "TRIALING", "PAST_DUE", "PAUSED", "INCOMPLETE"];

/** Cancel now; a refusal counts as done only if the provider reports CANCELED/EXPIRED. */
export async function cancelSubscriptionNowOrThrow(
	provider: PaymentProvider,
	subscriptionId: string,
): Promise<void> {
	try {
		await provider.cancelSubscription(subscriptionId, { mode: "immediate" });
	} catch (err) {
		const status = await provider
			.getSubscriptionStatus?.(subscriptionId)
			.catch(() => undefined);
		if (status === "CANCELED" || status === "EXPIRED") {
			log.info("subscription already ended at the provider", {
				subscriptionId,
				status,
			});
			return;
		}
		throw err;
	}
}

/**
 * Strict variant for callers that must not delete while billing continues:
 * tries every chargeable subscription, then rejects if any could not be cancelled.
 */
export async function cancelAllSubscriptionsForOrganizationOrThrow(
	organizationId: string,
): Promise<void> {
	const purchases = await getPurchasesByOrganizationId(organizationId);
	let attempted = 0;
	let failed = 0;
	for (const p of purchases) {
		if (p.type !== "SUBSCRIPTION" || !p.subscriptionId) continue;
		if (!CHARGEABLE_SUBSCRIPTION_STATUSES.includes(p.status)) continue;
		attempted++;
		const provider = resolvePaymentProviderById(p.provider);
		if (!provider) {
			failed++;
			log.warn(
				"subscription's provider is not available — cancel it manually at that provider",
				{
					organizationId,
					subscriptionId: p.subscriptionId,
					subscriptionProvider: p.provider,
				},
			);
			continue;
		}
		try {
			await cancelSubscriptionNowOrThrow(provider, p.subscriptionId);
		} catch (err) {
			failed++;
			log.error("cancelSubscription failed", {
				organizationId,
				subscriptionId: p.subscriptionId,
				err: String(err),
			});
		}
	}
	if (failed > 0) {
		throw new Error(
			`${failed} of ${attempted} subscriptions could not be cancelled`,
		);
	}
}
