/**
 * Business-logic hooks that keep external payment providers in sync with
 * membership/organization changes inside Better-Auth.
 *
 * Wired from auth hooks; actual provider calls delegate to
 * `@fuutu/payments`. Failures are logged but never propagate —
 * auth flows must not block on payment-provider availability.
 */
import { countOrganizationMembers, getPurchasesByUserId } from "@fuutu/db";
import { createLogger } from "@fuutu/logs";
import {
	CHARGEABLE_SUBSCRIPTION_STATUSES,
	cancelAllSubscriptionsForOrganization,
	cancelAllSubscriptionsForOrganizationOrThrow,
	cancelSubscriptionNowOrThrow,
	resolvePaymentProviderById,
	updateSeatsInOrganizationSubscription,
} from "@fuutu/payments";
import { paymentsConfig } from "@fuutu/payments/config";

const log = createLogger({ scope: "auth:payments-sync" });

type UserPurchase = Awaited<ReturnType<typeof getPurchasesByUserId>>[number];

/**
 * Recomputes the current member count of the org and syncs it with the
 * payment provider. No-op when the org has no active subscription or
 * `paymentsConfig.seatSync` is "none".
 */
export async function syncSeatsForOrganization(
	organizationId: string,
): Promise<void> {
	if (paymentsConfig.seatSync === "none") return;
	try {
		const seats = await countOrganizationMembers(organizationId);
		await updateSeatsInOrganizationSubscription(organizationId, seats);
	} catch (err) {
		log.error("syncSeatsForOrganization failed", {
			organizationId,
			err: String(err),
		});
	}
}

/**
 * `hooks.after` on `/organization/leave` — Better Auth runs no
 * organizationHooks there, so `afterRemoveMember`'s seat sync never ran
 * when a member left. Only once leaving succeeded.
 */
export async function syncSeatsAfterLeave(
	input: { path: string | undefined; returned: unknown; body: unknown },
	sync: (organizationId: string) => Promise<void> = syncSeatsForOrganization,
): Promise<void> {
	if (input.path !== "/organization/leave") return;
	if (input.returned instanceof Error) return;
	const organizationId =
		typeof input.body === "object" &&
		input.body !== null &&
		"organizationId" in input.body
			? input.body.organizationId
			: undefined;
	if (typeof organizationId !== "string" || !organizationId) return;
	await sync(organizationId);
}

export async function cancelActiveSubscriptionsForUser(
	userId: string,
): Promise<void> {
	let purchases: Awaited<ReturnType<typeof getPurchasesByUserId>>;
	try {
		purchases = await getPurchasesByUserId(userId);
	} catch (err) {
		log.error("cancelActiveSubscriptionsForUser: load failed", {
			userId,
			err: String(err),
		});
		return;
	}

	// Each subscription is cancelled through the provider it was created
	// with — never through whichever provider is active now. `allSettled` so
	// a single provider failure does not leave the rest dangling.
	const results = await Promise.allSettled(
		purchases
			.filter(
				(p): p is UserPurchase & { subscriptionId: string } =>
					p.type === "SUBSCRIPTION" &&
					p.subscriptionId != null &&
					(p.status === "ACTIVE" || p.status === "TRIALING"),
			)
			.map((p) => {
				const provider = resolvePaymentProviderById(p.provider);
				if (!provider) {
					log.warn(
						"cancelActiveSubscriptionsForUser: unknown provider, cancel it manually",
						{
							userId,
							provider: p.provider,
							subscriptionId: p.subscriptionId,
						},
					);
					return Promise.resolve();
				}
				return provider.cancelSubscription(p.subscriptionId, {
					mode: "immediate",
				});
			}),
	);
	for (const r of results) {
		if (r.status === "rejected") {
			log.error("cancelActiveSubscriptionsForUser: one cancel failed", {
				userId,
				err: String(r.reason),
			});
		}
	}
}

export async function cancelActiveSubscriptionsForOrganization(
	organizationId: string,
): Promise<void> {
	try {
		await cancelAllSubscriptionsForOrganization(organizationId);
	} catch (err) {
		log.error("cancelActiveSubscriptionsForOrganization failed", {
			organizationId,
			err: String(err),
		});
	}
}

/**
 * Thrown by the `…OrThrow` variants: at least one subscription is still
 * billing (provider rejected, provider unavailable or purchases
 * unreadable). Details are logged; the message stays generic.
 */
export class SubscriptionCancellationError extends Error {
	constructor(message = "Subscriptions could not be cancelled") {
		super(message);
		this.name = "SubscriptionCancellationError";
	}
}

/**
 * Strict `cancelActiveSubscriptionsForUser` for support deletes: tries
 * every cancel — every status that can still charge
 * (`CHARGEABLE_SUBSCRIPTION_STATUSES`) — then throws
 * `SubscriptionCancellationError` if any subscription is still billing.
 */
export async function cancelActiveSubscriptionsForUserOrThrow(
	userId: string,
): Promise<void> {
	let purchases: Awaited<ReturnType<typeof getPurchasesByUserId>>;
	try {
		purchases = await getPurchasesByUserId(userId);
	} catch (err) {
		log.error("cancelActiveSubscriptionsForUser: load failed", {
			userId,
			err: String(err),
		});
		throw new SubscriptionCancellationError();
	}

	let failed = 0;
	const results = await Promise.allSettled(
		purchases
			.filter(
				(p): p is UserPurchase & { subscriptionId: string } =>
					p.type === "SUBSCRIPTION" &&
					p.subscriptionId != null &&
					CHARGEABLE_SUBSCRIPTION_STATUSES.includes(p.status),
			)
			.map((p) => {
				const provider = resolvePaymentProviderById(p.provider);
				if (!provider) {
					failed++;
					log.warn(
						"cancelActiveSubscriptionsForUser: unknown provider, cancel it manually",
						{
							userId,
							provider: p.provider,
							subscriptionId: p.subscriptionId,
						},
					);
					return Promise.resolve();
				}
				return cancelSubscriptionNowOrThrow(provider, p.subscriptionId);
			}),
	);
	for (const r of results) {
		if (r.status === "rejected") {
			failed++;
			log.error("cancelActiveSubscriptionsForUser: one cancel failed", {
				userId,
				err: String(r.reason),
			});
		}
	}
	if (failed > 0) throw new SubscriptionCancellationError();
}

/**
 * Strict `cancelActiveSubscriptionsForOrganization` for support deletes:
 * throws `SubscriptionCancellationError` if any subscription is still
 * billing.
 */
export async function cancelActiveSubscriptionsForOrganizationOrThrow(
	organizationId: string,
): Promise<void> {
	try {
		await cancelAllSubscriptionsForOrganizationOrThrow(organizationId);
	} catch (err) {
		log.error("cancelActiveSubscriptionsForOrganization failed", {
			organizationId,
			err: String(err),
		});
		throw new SubscriptionCancellationError();
	}
}
