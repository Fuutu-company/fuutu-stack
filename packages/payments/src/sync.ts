/**
 * Turns normalized provider events into Purchase rows — the one place webhook
 * events become DB state. Failures propagate so the provider retries.
 * Docs: payments/webhooks
 */

import {
	grantRecurringCredits,
	grantTopUpCredits,
	resetRecurringCredits,
	revokeRecurringCredits,
	revokeTopUpCredits,
} from "@fuutu/credits";
import {
	createPurchase,
	getActiveOneTimePlanPurchase,
	getActiveSubscriptionsForOwner,
	getCreditBalance,
	getOneTimePurchaseByPaymentRef,
	getPurchaseByCheckoutEventId,
	getPurchaseByProviderSubscriptionId,
	getPurchasesByOrganizationId,
	getPurchasesByUserId,
	isUniqueViolation,
	PURCHASE_PAYMENT_REF_KEY,
	type PurchaseOwner,
	setOrganizationPaymentsCustomerId,
	setPaymentsCustomerId,
	updatePurchase,
	upsertInvoiceByProviderId,
} from "@fuutu/db";
import { type AuditEventIdInput, audit, createLogger } from "@fuutu/logs";
import { dispatchEvent, type WebhookEventType } from "@fuutu/webhooks";
import { z } from "zod";
import { getPlanSubscription, shouldSupersede } from "./billing-policy";
import {
	CREDIT_TOPUPS,
	CREDITS,
	MANUAL_PROVIDER_ID,
	type PlanId,
} from "./config";
import {
	getCreditTopupPriceId,
	getOneTimePlanPriceIds,
	getPlanIdForProductId,
} from "./config.server";
import { loadCreditSources, metersLedBySubscription } from "./credit-sources";
import { notifyPurchaseChanged } from "./extensions";
import { creditGrantValue } from "./merge";
import { resolvePaymentProviderById } from "./resolve";
import {
	type PaymentProvider,
	PaymentsDisabledError,
	type ProviderEvent,
	type ProviderEventType,
	type ProviderInvoiceData,
	type PurchaseStatusLiteral,
	WebhookConfigError,
} from "./types";

const log = createLogger({ scope: "payments:sync" });

/** Fallback subscription period when an event carries no currentPeriodEnd. */
const DEFAULT_PERIOD_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Statuses an activation-type event may not overwrite: terminal (a late
 * activation must not resurrect a dead sub), SCHEDULED_CANCEL (a renewal must
 * not undo it), PAST_DUE/PAUSED (they recover only via RECOVERABLE_STATUSES).
 */
const PROTECTED_STATUSES: PurchaseStatusLiteral[] = [
	"SCHEDULED_CANCEL",
	"PAST_DUE",
	"PAUSED",
	"CANCELED",
	"EXPIRED",
];

/** Protected statuses activated/renewed may leave; checkout.completed never does. */
const RECOVERABLE_STATUSES: PurchaseStatusLiteral[] = ["PAST_DUE", "PAUSED"];

const ACTIVE_STATUSES: PurchaseStatusLiteral[] = ["ACTIVE", "TRIALING"];

const DEFAULT_STATUS_FOR_TYPE: Partial<
	Record<ProviderEventType, PurchaseStatusLiteral>
> = {
	"subscription.activated": "ACTIVE",
	"subscription.renewed": "ACTIVE",
	"subscription.updated": "ACTIVE",
	"subscription.past_due": "PAST_DUE",
	"subscription.paused": "PAUSED",
	"subscription.scheduled_cancel": "SCHEDULED_CANCEL",
	"subscription.canceled": "CANCELED",
	"subscription.expired": "EXPIRED",
	"checkout.completed": "ACTIVE",
	"one_time.purchased": "ACTIVE",
};

/**
 * Applies normalized provider events to the Purchase table. Idempotent; throws
 * an AggregateError on any failure so the webhook returns 5xx and the provider retries.
 */
export async function processWebhookEvents(
	providerId: string,
	events: ProviderEvent[],
): Promise<void> {
	// Manual plans are written by ./manual-billing, never by an event.
	if (providerId === MANUAL_PROVIDER_ID) {
		throw new Error(
			`[payments] "${MANUAL_PROVIDER_ID}" is not a payment provider — events are rejected`,
		);
	}
	const failures: Error[] = [];
	for (const event of events) {
		try {
			await processSingleEvent(providerId, event);
		} catch (err) {
			log.error("failed to process webhook event", {
				provider: providerId,
				eventType: event.type,
				subscriptionId: event.subscriptionId,
				err: String(err),
			});
			failures.push(err instanceof Error ? err : new Error(String(err)));
		}
	}
	if (failures.length > 0) {
		throw new AggregateError(
			failures,
			`${failures.length} webhook event(s) failed for provider ${providerId}`,
		);
	}
}

async function processSingleEvent(
	providerId: string,
	event: ProviderEvent,
): Promise<void> {
	const { type, subscriptionId, productId, metadata } = event;
	const metadataUserId = extractId(metadata, "user_id");
	const metadataOrgId = extractId(metadata, "organization_id");
	// Owner XOR (DB CHECK): with both ids, the organization owns the purchase.
	const organizationId = metadataOrgId ? metadataOrgId : null;
	const userId = organizationId ? null : metadataUserId;

	log.info("processing webhook event", {
		provider: providerId,
		type,
		subscriptionId,
		productId,
		userId,
		organizationId,
	});

	if (type === "payment.reversed") {
		await handlePaymentReversed(providerId, event);
		return;
	}

	// The event type is authoritative, even when a provider echoes a subscriptionId.
	const isOneTimePurchase =
		type === "one_time.purchased" ||
		(type === "checkout.completed" && !subscriptionId);
	if (isOneTimePurchase) {
		await handleOneTimePurchase(providerId, event, userId, organizationId);
		return;
	}

	// subscription.activated follows and creates the purchase.
	if (type === "checkout.completed" && subscriptionId && !productId) {
		log.info(
			"checkout.completed with subscription, waiting for subscription.activated",
			{
				subscriptionId,
			},
		);
		return;
	}

	if (!subscriptionId) {
		log.warn("subscription event without subscriptionId, skipping", { type });
		return;
	}

	const existing = await getPurchaseByProviderSubscriptionId(
		providerId,
		subscriptionId,
	);

	if (existing) {
		const userIdToSet =
			!existing.userId && !existing.organizationId && userId ? userId : null;
		// The stored owner is authoritative (renewals often lack metadata); never merge
		// in the other owner type — credit rows are owner-XOR.
		const resolvedUserId =
			existing.userId ?? (existing.organizationId ? null : userId);
		const resolvedOrganizationId =
			existing.organizationId ?? (existing.userId ? null : organizationId);
		const writtenStatus = await updateExistingPurchase(
			providerId,
			existing.id,
			event,
			existing,
			resolvedUserId,
			resolvedOrganizationId,
			userIdToSet,
		);
		const storedStatus = existing.status as PurchaseStatusLiteral;
		const nowStatus = writtenStatus ?? storedStatus;
		// The subscription ended: its unused recurring credits go with it.
		if (
			writtenStatus !== undefined &&
			TERMINAL_STATUSES.includes(writtenStatus) &&
			!TERMINAL_STATUSES.includes(storedStatus)
		) {
			await revokeCreditsUnlessOtherAccess(
				subscriptionId,
				resolvedUserId,
				resolvedOrganizationId,
				"subscription_ended",
			);
		}
		// First payment cleared (Stripe incomplete → active after SEPA/ACH): run the
		// supersede and credit grant skipped at creation.
		const becameActive =
			writtenStatus !== undefined &&
			ACTIVE_STATUSES.includes(writtenStatus) &&
			!ACTIVE_STATUSES.includes(storedStatus) &&
			!PROTECTED_STATUSES.includes(storedStatus);
		if (becameActive) {
			const activatedProductId =
				event.productId ?? existing.productId ?? existing.priceId;
			await cancelOldSubscriptionsForOwner(
				{ ...event, productId: activatedProductId },
				subscriptionId,
				resolvedUserId,
				resolvedOrganizationId,
			);
			await grantCreditsForSubscription(
				{ ...event, productId: activatedProductId },
				resolvedUserId,
				resolvedOrganizationId,
			);
		}
		// Stripe invoice events persist an Invoice row, also when the status was protected.
		if (event.invoice) {
			await recordProviderInvoice(providerId, event.invoice, {
				userId: resolvedUserId,
				organizationId: resolvedOrganizationId,
				// Invoice.userId is required: org purchases attribute to the checkout's user_id.
				attributionUserId: extractId(
					isRecord(existing.metadata) ? existing.metadata : undefined,
					"user_id",
				),
			});
		}
		// Redelivery: retry the grant, which a first delivery may have failed; matching
		// meters are skipped. Never for protected or unpaid rows.
		if (
			!becameActive &&
			isSubscriptionActivationType(type) &&
			!PROTECTED_STATUSES.includes(storedStatus) &&
			ACTIVE_STATUSES.includes(nowStatus)
		) {
			await grantCreditsForSubscription(
				event,
				resolvedUserId,
				resolvedOrganizationId,
			);
		}
		await notifyPurchaseChanged(resolvedUserId, resolvedOrganizationId);
		return;
	}

	if (isSubscriptionActivationType(type)) {
		await createNewSubscriptionPurchase(
			providerId,
			event,
			userId,
			organizationId,
		);
	}
}

async function handleOneTimePurchase(
	providerId: string,
	event: ProviderEvent,
	userId: string | null,
	organizationId: string | null,
): Promise<void> {
	if (!event.productId) {
		log.warn("one-time purchase event without productId, skipping", {
			type: event.type,
		});
		return;
	}

	// Dedup on the (provider, checkoutEventId) unique index, before the owner
	// check: the stored row supplies the owner when a redelivery carries none.
	const eventId = event.eventId ?? null;
	if (eventId) {
		const existing = await getPurchaseByCheckoutEventId(providerId, eventId);
		if (existing) {
			log.info("duplicate checkout.completed, re-checking top-up grant", {
				eventId,
				purchaseId: existing.id,
			});
			await grantTopUpCreditsForStoredPurchase(
				existing,
				event,
				userId,
				organizationId,
			);
			await notifyStoredPurchaseOwner(existing, userId, organizationId);
			return;
		}
	}

	if (!userId && !organizationId) {
		// Ownerless rows fail assertSingleOwner: skip rather than retry a poisoned event.
		log.error("checkout.completed without owner metadata, skipping", {
			productId: event.productId,
		});
		return;
	}

	let purchaseId: string;
	try {
		const purchase = await createPurchase({
			type: "ONE_TIME",
			status: "ACTIVE",
			provider: providerId,
			priceId: event.productId,
			productId: event.productId,
			customerId: event.customerId ?? null,
			quantity: event.units,
			userId,
			organizationId,
			currentPeriodEnd: event.currentPeriodEnd ?? null,
			// Lets a later payment.reversed find this purchase.
			metadata: event.paymentRef
				? { ...event.metadata, [PURCHASE_PAYMENT_REF_KEY]: event.paymentRef }
				: event.metadata,
			checkoutEventId: eventId,
		});
		purchaseId = purchase.id;
	} catch (err) {
		if (isUniqueViolation(err)) {
			// A concurrent redelivery won: retry the grant on its row, which may have
			// failed before its 5xx.
			const winner = eventId
				? await getPurchaseByCheckoutEventId(providerId, eventId)
				: null;
			if (winner) {
				log.info("duplicate checkout.completed (unique constraint)", {
					eventId,
					purchaseId: winner.id,
				});
				await grantTopUpCreditsForStoredPurchase(
					winner,
					event,
					userId,
					organizationId,
				);
				await notifyStoredPurchaseOwner(winner, userId, organizationId);
				return;
			}
			// Another constraint, or no eventId: propagate so the provider retries.
			throw err;
		}
		throw err;
	}
	log.info("created one-time purchase", {
		provider: providerId,
		productId: event.productId,
		userId,
		organizationId,
	});

	// Emit with the row, before anything that can throw: a retry takes the
	// dedup path above, which never emits — invoice.paid would be lost.
	await emitWebhookEvent("invoice.paid", userId, organizationId, {
		purchaseId,
		productId: event.productId,
		provider: providerId,
	});

	// Failures propagate; dedup above makes the retry safe.
	await grantTopUpCreditsForPurchase(event, userId, organizationId, purchaseId);

	await notifyPurchaseChanged(userId, organizationId);
}

async function createNewSubscriptionPurchase(
	providerId: string,
	event: ProviderEvent,
	userId: string | null,
	organizationId: string | null,
): Promise<void> {
	if (!event.productId) {
		log.error("subscription activation without productId, skipping", {
			subscriptionId: event.subscriptionId,
		});
		return;
	}
	if (!userId && !organizationId) {
		log.error("subscription activation without owner metadata, skipping", {
			subscriptionId: event.subscriptionId,
		});
		return;
	}

	const subId = event.subscriptionId;
	if (!subId) {
		log.error("subscription activation without subscriptionId, skipping");
		return;
	}
	const status =
		event.status ?? DEFAULT_STATUS_FOR_TYPE[event.type] ?? "ACTIVE";
	// Only a paid or trialing subscription supersedes and grants; INCOMPLETE does
	// both once it turns active (becameActive).
	const grants = ACTIVE_STATUSES.includes(status);

	if (grants) {
		await cancelOldSubscriptionsForOwner(
			{ ...event, productId: event.productId },
			subId,
			userId,
			organizationId,
		);
	}

	await createPurchase({
		type: "SUBSCRIPTION",
		status,
		provider: providerId,
		priceId: event.productId,
		productId: event.productId,
		subscriptionId: event.subscriptionId,
		customerId: event.customerId ?? null,
		quantity: event.units,
		userId,
		organizationId,
		currentPeriodEnd: event.currentPeriodEnd ?? null,
		metadata: event.metadata,
	});

	// Emit with the row, before anything that can throw: a retry takes the
	// existing-purchase path, which never emits subscription.created.
	await emitWebhookEvent("subscription.created", userId, organizationId, {
		subscriptionId: event.subscriptionId,
		productId: event.productId,
		status,
		provider: providerId,
	});

	const customerId = event.customerId ?? null;
	if (customerId) {
		if (organizationId) {
			await setOrganizationPaymentsCustomerId(organizationId, customerId);
		} else if (userId) {
			await setPaymentsCustomerId(userId, customerId);
		}
	}

	log.info("created subscription purchase", {
		provider: providerId,
		subscriptionId: event.subscriptionId,
		status,
		userId,
		organizationId,
	});

	// Failures propagate; the redelivery path retries the grant.
	if (grants) {
		await grantCreditsForSubscription(event, userId, organizationId);
	}

	await notifyPurchaseChanged(userId, organizationId);
}

/** Upserts by `<providerId>:<invoice.id>` so a redelivery refreshes the row. Only Stripe sends invoices. */
async function recordProviderInvoice(
	providerId: string,
	invoice: ProviderInvoiceData,
	owner: {
		userId: string | null;
		organizationId: string | null;
		attributionUserId: string | null;
	},
): Promise<void> {
	const userId = owner.userId ?? owner.attributionUserId;
	if (!userId) {
		// Invoice.userId is required: log rather than retry.
		log.warn("invoice event without attributable user, skipping", {
			providerInvoiceId: invoice.id,
			organizationId: owner.organizationId,
		});
		return;
	}
	await upsertInvoiceByProviderId({
		providerInvoiceId: `${providerId}:${invoice.id}`,
		userId,
		organizationId: owner.organizationId,
		url: invoice.url ?? null,
		pdfUrl: invoice.pdfUrl ?? null,
		amount: invoice.amount,
		currency: invoice.currency,
		status: invoice.status,
		issuedAt: invoice.issuedAt ?? new Date(),
		paidAt: invoice.paidAt ?? null,
	});
}

async function updateExistingPurchase(
	providerId: string,
	purchaseId: string,
	event: ProviderEvent,
	stored: {
		status: PurchaseStatusLiteral | string | null;
		currentPeriodEnd?: Date | null;
		productId?: string | null;
	},
	userId: string | null,
	organizationId: string | null,
	userIdToSet: string | null = null,
): Promise<PurchaseStatusLiteral | undefined> {
	const currentStatusLit = stored.status as PurchaseStatusLiteral;
	const isProtected = PROTECTED_STATUSES.includes(currentStatusLit);

	// A canceled sub keeps its period only if the row granted access for it: no
	// free period for a trial or an unpaid PAST_DUE/PAUSED row (Creem still sends
	// a future period end).
	let resolvedStatus = event.status ?? DEFAULT_STATUS_FOR_TYPE[event.type];
	if (event.type === "subscription.canceled") {
		const keepsPeriod =
			(currentStatusLit === "ACTIVE" ||
				(currentStatusLit === "SCHEDULED_CANCEL" &&
					isFuture(stored.currentPeriodEnd))) &&
			isFuture(event.currentPeriodEnd);
		resolvedStatus = keepsPeriod ? "SCHEDULED_CANCEL" : "CANCELED";
	} else if (
		event.type === "subscription.scheduled_cancel" &&
		RECOVERABLE_STATUSES.includes(currentStatusLit)
	) {
		resolvedStatus = undefined;
	}

	const revival = resolvedStatus
		? await lateRevival(providerId, event, currentStatusLit, resolvedStatus)
		: "none";
	if (revival === "blocked") {
		log.info("keeping status on a late event", {
			purchaseId,
			eventType: event.type,
			currentStatus: currentStatusLit,
			eventStatus: resolvedStatus,
		});
		resolvedStatus = undefined;
	}

	// A late event never moves the period end back, except on a plan switch.
	let periodEnd = isOlderPeriodEnd(event, stored)
		? undefined
		: event.currentPeriodEnd;

	// A late past_due describes an older state: it may not lock out a row
	// the provider still reports granting.
	if (
		resolvedStatus === "PAST_DUE" &&
		(await isLatePastDue(providerId, event, currentStatusLit, stored))
	) {
		log.info("keeping a granting subscription on a late past_due", {
			purchaseId,
			eventType: event.type,
			currentStatus: currentStatusLit,
		});
		resolvedStatus = undefined;
		periodEnd = undefined;
	}

	if (
		isProtected &&
		revival !== "confirmed" &&
		isSubscriptionActivationType(event.type) &&
		!isRecoveryTransition(event.type, currentStatusLit) &&
		!(await isResumeTransition(
			providerId,
			event,
			currentStatusLit,
			stored.currentPeriodEnd,
		))
	) {
		log.info("keeping protected status on activation-type event", {
			purchaseId,
			currentStatus: currentStatusLit,
			eventType: event.type,
		});
		await updatePurchase({
			id: purchaseId,
			...(userIdToSet && { userId: userIdToSet }),
			...(periodEnd !== undefined && { currentPeriodEnd: periodEnd }),
			...productFields(event),
			...(event.units !== undefined && { quantity: event.units }),
		});
		return undefined;
	}

	await updatePurchase({
		id: purchaseId,
		...(userIdToSet && { userId: userIdToSet }),
		...(resolvedStatus && { status: resolvedStatus }),
		...(periodEnd !== undefined && { currentPeriodEnd: periodEnd }),
		...productFields(event),
		...(event.customerId !== undefined && { customerId: event.customerId }),
		...(event.units !== undefined && { quantity: event.units }),
	});
	log.info("updated purchase", { purchaseId, status: resolvedStatus });

	// Failures propagate; the reset is idempotent on redelivery.
	if (event.type === "subscription.renewed" && event.currentPeriodEnd) {
		await resetCreditsOnRenewal(event, userId, organizationId);
	}

	await emitWebhookEvent(
		event.type === "subscription.canceled"
			? "subscription.canceled"
			: "subscription.updated",
		userId,
		organizationId,
		{
			purchaseId,
			subscriptionId: event.subscriptionId,
			status: resolvedStatus,
			provider: providerId,
		},
		{
			planId: {
				from: planIdOf(stored.productId),
				to: planIdOf(event.productId ?? stored.productId),
			},
			status: {
				from: stored.status ?? null,
				to: resolvedStatus ?? stored.status ?? null,
			},
		},
	);
	return resolvedStatus;
}

/**
 * Cancels the owner's subscriptions the new one supersedes (`shouldSupersede`).
 * Provider first, then DB: if the provider cancel fails the row stays ACTIVE,
 * since the customer is still billed; the provider's cancel webhook converges it.
 */
async function cancelOldSubscriptionsForOwner(
	activatedEvent: ProviderEvent & { productId: string },
	newSubscriptionId: string,
	userId: string | null,
	organizationId: string | null,
): Promise<void> {
	const owner: PurchaseOwner | null = organizationId
		? { organizationId }
		: userId
			? { userId }
			: null;
	if (!owner) return;
	const ownerPurchases =
		"organizationId" in owner
			? await getPurchasesByOrganizationId(owner.organizationId)
			: await getPurchasesByUserId(owner.userId);
	const activated = {
		planId: getPlanIdForProductId(activatedEvent.productId) ?? null,
		productId: activatedEvent.productId,
		subscriptionId: newSubscriptionId,
		owner,
	};

	for (const old of ownerPurchases) {
		if (
			old.type !== "SUBSCRIPTION" ||
			!old.subscriptionId ||
			old.subscriptionId === newSubscriptionId ||
			!ACTIVE_STATUSES.includes(old.status as PurchaseStatusLiteral) ||
			// Manual plans are never superseded; an admin ends them.
			old.provider === MANUAL_PROVIDER_ID
		) {
			continue;
		}
		const oldProductId = old.productId ?? old.priceId ?? null;
		const supersede = await shouldSupersede(activated, {
			planId: oldProductId
				? (getPlanIdForProductId(oldProductId) ?? null)
				: null,
			productId: oldProductId,
			subscriptionId: old.subscriptionId,
			purchaseId: old.id,
			status: old.status,
		});
		if (!supersede) {
			log.info("kept active subscription alongside the new one", {
				keptSubscriptionId: old.subscriptionId,
				newSubscriptionId,
			});
			continue;
		}

		// Cancel via the old sub's own provider: after a switch the active one would
		// cancel nothing or the wrong sub.
		const provider = resolvePaymentProviderById(old.provider);
		if (!provider) {
			log.warn(
				"old subscription's provider is not available — cancel it manually at that provider",
				{
					oldSubscriptionId: old.subscriptionId,
					subscriptionProvider: old.provider,
					newSubscriptionId,
				},
			);
		} else {
			try {
				await provider.cancelSubscription(old.subscriptionId, {
					mode: "immediate",
				});
				log.info("canceled old subscription at provider", {
					oldSubscriptionId: old.subscriptionId,
					newSubscriptionId,
					provider: provider.id,
				});
			} catch (err) {
				// Creem answers non-2xx for an already-ended sub, which may close. Otherwise
				// it is still billed: keep the row ACTIVE.
				if (await isEndedAtProvider(provider, old.subscriptionId)) {
					log.info("old subscription already ended at provider", {
						oldSubscriptionId: old.subscriptionId,
						newSubscriptionId,
						provider: provider.id,
					});
				} else {
					log.error(
						"failed to cancel old subscription at provider — left ACTIVE; cancel it at the provider, its cancel webhook updates the row",
						{
							oldSubscriptionId: old.subscriptionId,
							newSubscriptionId,
							provider: provider.id,
							err: String(err),
						},
					);
					continue;
				}
			}
		}

		try {
			await updatePurchase({
				id: old.id,
				status: "CANCELED",
			});
			log.info("marked old subscription as canceled in DB", {
				oldSubscriptionId: old.subscriptionId,
				newSubscriptionId,
			});
		} catch (err) {
			// The provider's cancel webhook normally converges the row.
			log.error(
				"CRITICAL: failed to mark old subscription as canceled in DB after provider cancel succeeded",
				{
					oldSubscriptionId: old.subscriptionId,
					newSubscriptionId,
					provider: old.provider,
					err: String(err),
				},
			);
		}
	}
}

const PAYMENT_REVERSED = "payment_reversed";

// Providers don't order events: a fast refund can precede its checkout, so an
// unmatched reversal is retried this long.
const EARLY_REVERSAL_RETRY_MS = 24 * 60 * 60 * 1000;

/** Throws (→ non-2xx → redelivery) while an unmatched reversal is recent. */
function retryEarlyReversal(event: ProviderEvent): void {
	if (!event.occurredAt) return;
	if (Date.now() - event.occurredAt.getTime() >= EARLY_REVERSAL_RETRY_MS) {
		return;
	}
	throw new Error(
		"payment reversed before its purchase was stored — retry later",
	);
}

/**
 * Refund or dispute: cancel the subscription at the provider (a refund doesn't
 * stop future charges), or close a one-time purchase found by paymentRef; then
 * revoke the unused credits. Unknown references are acked.
 */
async function handlePaymentReversed(
	providerId: string,
	event: ProviderEvent,
): Promise<void> {
	if (event.subscriptionId) {
		const row = await getPurchaseByProviderSubscriptionId(
			providerId,
			event.subscriptionId,
		);
		if (!row) {
			retryEarlyReversal(event);
			log.warn("payment reversed for an unknown subscription, skipping", {
				provider: providerId,
				subscriptionId: event.subscriptionId,
			});
			return;
		}
		if (!TERMINAL_STATUSES.includes(row.status as PurchaseStatusLiteral)) {
			const provider = resolvePaymentProviderById(providerId);
			if (!provider) {
				log.warn(
					"reversed subscription's provider is not available — cancel it manually at that provider",
					{ provider: providerId, subscriptionId: event.subscriptionId },
				);
			} else {
				try {
					await provider.cancelSubscription(event.subscriptionId, {
						mode: "immediate",
					});
				} catch (err) {
					if (!(await isEndedAtProvider(provider, event.subscriptionId))) {
						throw err;
					}
				}
			}
			await updatePurchase({ id: row.id, status: "CANCELED" });
			await emitWebhookEvent(
				"subscription.canceled",
				row.userId,
				row.organizationId,
				{
					purchaseId: row.id,
					subscriptionId: event.subscriptionId,
					status: "CANCELED",
					provider: providerId,
				},
				{
					planId: {
						from: planIdOf(row.productId ?? row.priceId),
						to: planIdOf(row.productId ?? row.priceId),
					},
					status: { from: row.status, to: "CANCELED" },
				},
			);
		}
		await revokeCreditsUnlessOtherAccess(
			event.subscriptionId,
			row.userId,
			row.organizationId,
			PAYMENT_REVERSED,
		);
		log.warn("subscription payment reversed — subscription ended", {
			provider: providerId,
			subscriptionId: event.subscriptionId,
			purchaseId: row.id,
		});
		await notifyPurchaseChanged(row.userId, row.organizationId);
		return;
	}

	if (event.paymentRef) {
		const row = await getOneTimePurchaseByPaymentRef(
			providerId,
			event.paymentRef,
		);
		if (!row) {
			retryEarlyReversal(event);
			log.warn("payment reversed for an unknown one-time purchase, skipping", {
				provider: providerId,
				paymentRef: event.paymentRef,
			});
			return;
		}
		if (row.status !== "CANCELED") {
			await updatePurchase({ id: row.id, status: "CANCELED" });
		}
		await revokeTopUpCredits({ purchaseId: row.id, reason: PAYMENT_REVERSED });
		log.warn("one-time payment reversed — purchase closed", {
			provider: providerId,
			purchaseId: row.id,
		});
		await notifyPurchaseChanged(row.userId, row.organizationId);
		return;
	}

	log.warn("payment reversed without a subscription or payment reference", {
		provider: providerId,
		eventId: event.eventId,
	});
}

/** Credit balances are per owner, so they stay while another subscription grants access. */
async function revokeCreditsUnlessOtherAccess(
	endedSubscriptionId: string,
	userId: string | null,
	organizationId: string | null,
	reason: string,
): Promise<void> {
	const owner: PurchaseOwner | null = organizationId
		? { organizationId }
		: userId
			? { userId }
			: null;
	if (!owner) return;
	const granting = await getActiveSubscriptionsForOwner(owner);
	if (granting.some((sub) => sub.subscriptionId !== endedSubscriptionId)) {
		return;
	}
	await revokeRecurringCredits({ ...owner, reason });
}

/** True only if the provider positively reports CANCELED/EXPIRED; anything else counts as billed. */
async function isEndedAtProvider(
	provider: PaymentProvider,
	subscriptionId: string,
): Promise<boolean> {
	if (!provider.getSubscriptionStatus) return false;
	try {
		const status = await provider.getSubscriptionStatus(subscriptionId);
		return status === "CANCELED" || status === "EXPIRED";
	} catch (err) {
		log.warn("subscription status lookup failed", {
			subscriptionId,
			provider: provider.id,
			err: String(err),
		});
		return false;
	}
}

/** Plan resolution reads productId, so a plan switch inside one subscription must move it with priceId. */
function productFields(
	event: ProviderEvent,
): { productId: string; priceId: string } | Record<string, never> {
	return event.productId
		? { productId: event.productId, priceId: event.productId }
		: {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractId(
	metadata: Record<string, unknown> | undefined,
	key: string,
): string | null {
	if (!metadata) return null;
	const value = metadata[key];
	return typeof value === "string" && value.length > 0 ? value : null;
}

function isSubscriptionActivationType(type: ProviderEventType): boolean {
	return (
		type === "subscription.activated" ||
		type === "subscription.renewed" ||
		type === "checkout.completed"
	);
}

const TERMINAL_STATUSES: PurchaseStatusLiteral[] = ["CANCELED", "EXPIRED"];

/**
 * Whether a late event may revive a row; the provider must confirm the status.
 * Terminal → ACTIVE/TRIALING: Creem retries a failed charge after expiry and
 * re-grants. PAST_DUE → active on subscription.updated: updates arrive hours
 * late. Fails closed.
 */
async function lateRevival(
	providerId: string,
	event: ProviderEvent,
	stored: PurchaseStatusLiteral,
	sent: PurchaseStatusLiteral,
): Promise<"none" | "confirmed" | "blocked"> {
	if (TERMINAL_STATUSES.includes(stored)) {
		if (TERMINAL_STATUSES.includes(sent)) return "none";
	} else if (
		event.type !== "subscription.updated" ||
		stored !== "PAST_DUE" ||
		!ACTIVE_STATUSES.includes(sent)
	) {
		return "none";
	}
	if (!ACTIVE_STATUSES.includes(sent)) return "blocked";
	try {
		return (await providerStatus(providerId, event)) === sent
			? "confirmed"
			: "blocked";
	} catch {
		return "blocked";
	}
}

/**
 * A PAST_DUE event must not downgrade a granting row the provider still reports
 * granting: Stripe can send invoice.paid before a delayed payment_failed.
 * A failed lookup throws so the provider redelivers.
 */
async function isLatePastDue(
	providerId: string,
	event: ProviderEvent,
	stored: PurchaseStatusLiteral,
	row: { currentPeriodEnd?: Date | null },
): Promise<boolean> {
	const grantsAccess =
		ACTIVE_STATUSES.includes(stored) ||
		(stored === "SCHEDULED_CANCEL" && isFuture(row.currentPeriodEnd));
	if (!grantsAccess) return false;
	const status = await providerStatus(providerId, event);
	return status !== undefined && GRANTING_STATUSES.includes(status);
}

const GRANTING_STATUSES: PurchaseStatusLiteral[] = [
	"ACTIVE",
	"TRIALING",
	"SCHEDULED_CANCEL",
];

const unconfiguredLookupWarned = new Set<string>();

/**
 * Live provider status; undefined when it cannot tell (no lookup, or a config
 * error a redelivery would hit forever). Other failures throw so the provider redelivers.
 */
async function providerStatus(
	providerId: string,
	event: ProviderEvent,
): Promise<PurchaseStatusLiteral | undefined> {
	if (!event.subscriptionId) return undefined;
	const provider = resolvePaymentProviderById(providerId);
	if (!provider?.getSubscriptionStatus) return undefined;
	try {
		return await provider.getSubscriptionStatus(event.subscriptionId);
	} catch (err) {
		if (
			err instanceof WebhookConfigError ||
			err instanceof PaymentsDisabledError
		) {
			if (!unconfiguredLookupWarned.has(providerId)) {
				unconfiguredLookupWarned.add(providerId);
				log.warn("subscription status lookup not configured", {
					provider: providerId,
					err: String(err),
				});
			}
			return undefined;
		}
		log.warn("subscription status lookup failed", {
			subscriptionId: event.subscriptionId,
			provider: providerId,
			err: String(err),
		});
		throw err;
	}
}

function isFuture(date: Date | null | undefined): boolean {
	return date != null && new Date(date).getTime() > Date.now();
}

/** The event's period end is older than the stored one, within one plan. */
function isOlderPeriodEnd(
	event: ProviderEvent,
	stored: { currentPeriodEnd?: Date | null; productId?: string | null },
): boolean {
	if (event.currentPeriodEnd === undefined || stored.currentPeriodEnd == null) {
		return false;
	}
	const planSwitch =
		event.productId !== undefined &&
		stored.productId != null &&
		event.productId !== stored.productId;
	return (
		!planSwitch &&
		new Date(event.currentPeriodEnd).getTime() <
			new Date(stored.currentPeriodEnd).getTime()
	);
}

/** checkout.completed on an existing purchase is a stale creation signal, not a recovery. */
function isRecoveryTransition(
	type: ProviderEventType,
	currentStatus: PurchaseStatusLiteral,
): boolean {
	return (
		(type === "subscription.activated" || type === "subscription.renewed") &&
		RECOVERABLE_STATUSES.includes(currentStatus)
	);
}

/**
 * Creem answers a resume with subscription.active: an ACTIVE event for the
 * stored period end (a renewal moves it) that the provider confirms. A
 * redelivered pre-cancel activation looks the same, so lookup failure keeps the cancel.
 */
async function isResumeTransition(
	providerId: string,
	event: ProviderEvent,
	currentStatus: PurchaseStatusLiteral,
	storedPeriodEnd: Date | null | undefined,
): Promise<boolean> {
	const candidate =
		event.type === "subscription.activated" &&
		currentStatus === "SCHEDULED_CANCEL" &&
		event.status === "ACTIVE" &&
		event.subscriptionId !== undefined &&
		event.currentPeriodEnd !== undefined &&
		storedPeriodEnd != null &&
		new Date(event.currentPeriodEnd).getTime() ===
			new Date(storedPeriodEnd).getTime();
	if (!candidate || !event.subscriptionId) return false;
	const provider = resolvePaymentProviderById(providerId);
	if (!provider?.getSubscriptionStatus) return false;
	try {
		return (
			(await provider.getSubscriptionStatus(event.subscriptionId)) === "ACTIVE"
		);
	} catch (err) {
		log.warn("resume confirmation lookup failed — keeping SCHEDULED_CANCEL", {
			subscriptionId: event.subscriptionId,
			provider: providerId,
			err: String(err),
		});
		return false;
	}
}

/** Best-effort: billing state is authoritative; delivery problems surface in the delivery worker. */
async function emitWebhookEvent(
	event: WebhookEventType,
	userId: string | null,
	organizationId: string | null,
	payload: Record<string, unknown>,
	auditChanges?: BillingAuditChanges,
): Promise<void> {
	await recordBillingAudit(
		event,
		userId,
		organizationId,
		payload,
		auditChanges,
	);
	try {
		await dispatchEvent({
			event,
			organizationId: organizationId ?? undefined,
			userId: organizationId ? undefined : (userId ?? undefined),
			payload,
		});
	} catch (err) {
		log.error("failed to dispatch webhook event", {
			event,
			err: String(err),
		});
	}
}

const BILLING_AUDIT_EVENTS: Partial<
	Record<WebhookEventType, { id: AuditEventIdInput; target: string }>
> = {
	"invoice.paid": { id: "billing.invoice.paid", target: "purchase" },
	"subscription.created": {
		id: "billing.subscription.created",
		target: "subscription",
	},
	// A customer-requested cancel is audited by the API; the provider's
	// confirmation is a plain update.
	"subscription.updated": {
		id: "billing.subscription.updated",
		target: "subscription",
	},
	"subscription.canceled": {
		id: "billing.subscription.updated",
		target: "subscription",
	},
};

type BillingAuditChanges = {
	planId?: { from: string | null; to: string | null };
	status?: { from: string | null; to: string | null };
};

const planIdOf = (productId: unknown): string | null =>
	typeof productId === "string"
		? (getPlanIdForProductId(productId) ?? null)
		: null;

/** The provider is the actor; userId keeps a personal purchase in its owner's activity. Never throws. */
async function recordBillingAudit(
	event: WebhookEventType,
	userId: string | null,
	organizationId: string | null,
	payload: Record<string, unknown>,
	changes?: BillingAuditChanges,
): Promise<void> {
	const mapped = BILLING_AUDIT_EVENTS[event];
	if (!mapped) return;
	const targetId =
		mapped.target === "purchase" ? payload.purchaseId : payload.subscriptionId;
	try {
		await audit.record(mapped.id, {
			userId: organizationId ? null : userId,
			organizationId,
			actorType: "provider",
			actorId: typeof payload.provider === "string" ? payload.provider : null,
			targetType: mapped.target,
			targetId: typeof targetId === "string" ? targetId : null,
			details: {
				planId: changes?.planId?.to ?? planIdOf(payload.productId),
				status: payload.status,
				provider: payload.provider,
			},
			changes,
		});
	} catch {
		// Audit must never fail a billing sync.
	}
}

/** Active plan product id: the gating subscription, else a lifetime one-time plan purchase. */
export async function getActivePlanId(
	userId?: string | null,
	organizationId?: string | null,
): Promise<string | null> {
	const owner: PurchaseOwner | null = organizationId
		? { organizationId }
		: userId
			? { userId }
			: null;
	if (!owner) return null;

	// Add-on subscriptions (`Plan.addonOf`) never stand for the plan.
	const subscription = await getPlanSubscription(owner);
	if (subscription) return subscription.productId ?? subscription.priceId;

	const oneTimePriceIds = getOneTimePlanPriceIds();
	if (oneTimePriceIds.length === 0) return null;
	const lifetime = await getActiveOneTimePlanPurchase(owner, oneTimePriceIds);
	return lifetime ? (lifetime.productId ?? lifetime.priceId) : null;
}

/** "unlimited" meters have no numeric balance and are skipped. */
function numericGrantsForPlan(
	planId: PlanId,
	seats = 1,
): Record<string, number> {
	const planCredits = CREDITS[planId] ?? {};
	const grants: Record<string, number> = {};
	for (const [meterKey, grant] of Object.entries(planCredits)) {
		const value = creditGrantValue(grant, seats);
		if (typeof value === "number" && value > 0) {
			grants[meterKey] = value;
		}
	}
	return grants;
}

/** Meters this subscription leads among the owner's plans (./credit-sources); null → its own plan applies. */
async function metersLedByEvent(
	event: ProviderEvent,
	userId: string | null,
	organizationId: string | null,
): Promise<{ led: Set<string>; amounts: Record<string, number> } | null> {
	if (!event.subscriptionId) return null;
	const owner: PurchaseOwner | null = organizationId
		? { organizationId }
		: userId
			? { userId }
			: null;
	if (!owner) return null;
	const state = await loadCreditSources(owner);
	const led = metersLedBySubscription(state, event.subscriptionId);
	if (!led) return null;
	// The merged amounts carry `{ perSeat }` grants resolved to seats.
	const amounts: Record<string, number> = {};
	for (const key of led) {
		const amount = state.merged[key]?.amount;
		if (typeof amount === "number" && amount > 0) amounts[key] = amount;
	}
	return { led, amounts };
}

async function grantCreditsForSubscription(
	event: ProviderEvent,
	userId: string | null,
	organizationId: string | null,
): Promise<void> {
	if (!event.productId || (!userId && !organizationId)) return;

	const planId = getPlanIdForProductId(event.productId);
	if (!planId) {
		log.info("no plan match for product ID, skipping credit grant", {
			productId: event.productId,
		});
		return;
	}

	const periodEnd =
		event.currentPeriodEnd ?? new Date(Date.now() + DEFAULT_PERIOD_MS);
	const leading = await metersLedByEvent(event, userId, organizationId);

	for (const [meterKey, planGrant] of Object.entries(
		numericGrantsForPlan(planId, event.units ?? 1),
	)) {
		// Another held plan grants more of this meter — it leads, not us.
		if (leading && !leading.led.has(meterKey)) continue;
		const grant = leading?.amounts[meterKey] ?? planGrant;
		// Skip meters already at this grant: redeliveries must not add duplicate credit_events.
		const existing = await getCreditBalance({
			userId: userId ?? undefined,
			organizationId: organizationId ?? undefined,
			meterKey,
		});
		if (
			existing &&
			existing.recurringGranted === grant &&
			existing.recurringPeriodEnd?.getTime() === periodEnd.getTime()
		) {
			continue;
		}
		await grantRecurringCredits({
			userId: userId ?? undefined,
			organizationId: organizationId ?? undefined,
			meterKey,
			amount: grant,
			periodEnd,
		});
	}

	log.info("granted credits for new subscription", {
		planId,
		userId,
		organizationId,
	});
}

async function resetCreditsOnRenewal(
	event: ProviderEvent,
	userId: string | null,
	organizationId: string | null,
): Promise<void> {
	if (!event.currentPeriodEnd || (!userId && !organizationId)) return;

	const planId = event.productId
		? getPlanIdForProductId(event.productId)
		: undefined;
	const leading = await metersLedByEvent(event, userId, organizationId);
	const led = leading?.led;
	const planGrants = planId
		? numericGrantsForPlan(planId, event.units ?? 1)
		: undefined;
	// Only meters this subscription leads renew; per-seat grants use the current seat count.
	const newGranted =
		planGrants && leading
			? Object.fromEntries(
					Object.entries(planGrants)
						.filter(([key]) => leading.led.has(key))
						.map(([key, value]) => [key, leading.amounts[key] ?? value]),
				)
			: planGrants;

	await resetRecurringCredits({
		userId: userId ?? undefined,
		organizationId: organizationId ?? undefined,
		newPeriodEnd: new Date(event.currentPeriodEnd),
		newGranted,
		...(led && { meterKeys: [...led] }),
	});

	log.info("reset credits on renewal", { userId, organizationId });
}

const TopupMetadataSchema = z.object({
	topup_id: z.string().min(1),
});

async function notifyStoredPurchaseOwner(
	purchase: { userId: string | null; organizationId: string | null },
	userId: string | null,
	organizationId: string | null,
): Promise<void> {
	await notifyPurchaseChanged(
		purchase.userId ?? (purchase.organizationId ? null : userId),
		purchase.organizationId ?? (purchase.userId ? null : organizationId),
	);
}

/** Retries the top-up grant on a stored purchase (idempotent per purchaseId); the stored owner wins. */
async function grantTopUpCreditsForStoredPurchase(
	purchase: {
		id: string;
		userId: string | null;
		organizationId: string | null;
	},
	event: ProviderEvent,
	userId: string | null,
	organizationId: string | null,
): Promise<void> {
	const grantUserId =
		purchase.userId ?? (purchase.organizationId ? null : userId);
	const grantOrganizationId =
		purchase.organizationId ?? (purchase.userId ? null : organizationId);
	await grantTopUpCreditsForPurchase(
		event,
		grantUserId,
		grantOrganizationId,
		purchase.id,
	);
}

/**
 * Amount and meter come from CREDIT_TOPUPS, never from echoed metadata a forged
 * checkout could inflate; the paid product must match the package's price id.
 */
async function grantTopUpCreditsForPurchase(
	event: ProviderEvent,
	userId: string | null,
	organizationId: string | null,
	purchaseId: string,
): Promise<void> {
	if (!event.productId || (!userId && !organizationId)) return;

	const parsed = TopupMetadataSchema.safeParse(event.metadata);
	if (!parsed.success) {
		return;
	}

	const topup = CREDIT_TOPUPS.find((t) => t.id === parsed.data.topup_id);
	if (!topup) {
		log.error("one-time purchase references unknown topup_id, skipping grant", {
			topupId: parsed.data.topup_id,
			productId: event.productId,
			purchaseId,
		});
		return;
	}

	// Otherwise a cheap product echoing a bigger package's topup_id gets the bigger amount.
	const expectedProductId = getCreditTopupPriceId(topup.id);
	if (!expectedProductId || expectedProductId !== event.productId) {
		log.error("top-up product does not match its package, skipping grant", {
			topupId: topup.id,
			productId: event.productId,
			purchaseId,
		});
		return;
	}

	await grantTopUpCredits({
		userId: userId ?? undefined,
		organizationId: organizationId ?? undefined,
		meterKey: topup.meterKey,
		amount: topup.amount,
		purchaseId,
	});

	log.info("granted top-up credits for one-time purchase", {
		purchaseId,
		topupId: topup.id,
		meterKey: topup.meterKey,
		amount: topup.amount,
		userId,
		organizationId,
	});
}
