/**
 * WebhookSync — shared, provider-agnostic business logic.
 *
 * Takes normalized `ProviderEvent[]` (from `provider.parseWebhook()`) and
 * mutates the `Purchase` table. This is the ONE place where webhook events
 * become database state, regardless of which provider emitted them.
 *
 * Key rules (extracted from real-world Creem/Stripe/Polar webhook handling):
 *   - Protected statuses: a renewal event must not undo a scheduled_cancel
 *   - Old subscriptions are canceled when a new one activates for the same
 *     owner — unless the policy keeps them (add-ons stack, see billing-policy)
 *   - checkout.completed for one-time purchases creates a Purchase directly
 *   - checkout.completed for subscriptions is handled by subscription.activated
 *   - subscription.canceled respects currentPeriodEnd (scheduled_cancel if future)
 *   - Event failures propagate so the HTTP handler returns 5xx and the
 *     provider retries — a swallowed error is a silently dropped event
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
 * Statuses that must not be overwritten by an activation-type event.
 * Three classes:
 *   - Terminal (CANCELED, EXPIRED): a real resubscribe creates a new
 *     subscriptionId — a late activation must never resurrect a dead sub.
 *   - User-intent (SCHEDULED_CANCEL): a renewal must not undo a scheduled
 *     cancel; un-cancel arrives via subscription.updated, or as a
 *     same-period ACTIVE activation (Creem resume, see isResumeTransition).
 *   - Recoverable (PAST_DUE, PAUSED): payment recovery / resume arrives as
 *     subscription.activated or subscription.renewed — blocking it would
 *     keep a paying customer gated out forever (see RECOVERABLE_STATUSES).
 */
const PROTECTED_STATUSES: PurchaseStatusLiteral[] = [
	"SCHEDULED_CANCEL",
	"PAST_DUE",
	"PAUSED",
	"CANCELED",
	"EXPIRED",
];

/**
 * Protected statuses that subscription.activated / subscription.renewed
 * may transition out of: PAST_DUE recovers when the retried payment
 * succeeds, PAUSED when the subscription resumes. checkout.completed is
 * a stale creation signal and never recovers an existing subscription.
 */
const RECOVERABLE_STATUSES: PurchaseStatusLiteral[] = ["PAST_DUE", "PAUSED"];

/** Statuses that count as "active" for feature gating. */
const ACTIVE_STATUSES: PurchaseStatusLiteral[] = ["ACTIVE", "TRIALING"];

/**
 * Map a ProviderEventType to the default PurchaseStatus when the event
 * payload doesn't carry an explicit status.
 */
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
 * Process an array of normalized provider events and update the Purchase
 * table accordingly. Idempotent — re-processing the same event is safe
 * because we look up by provider+subscriptionId (subscriptions) or
 * provider+checkoutEventId (one-time checkouts) before mutating.
 *
 * Throws an AggregateError when any event failed — the webhook handler
 * turns that into a 5xx so the provider retries the delivery instead of
 * treating silently-dropped events as acknowledged.
 */
export async function processWebhookEvents(
	providerId: string,
	events: ProviderEvent[],
): Promise<void> {
	// Admin-assigned plans are written by `./manual-billing`, never by an
	// event: nothing may sync events under the reserved manual id.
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
	// Owner XOR: exactly one owner column may be set on Purchase/credit
	// rows (DB CHECK constraint). When both ids arrive in checkout metadata
	// the organization owns the billing relationship — user_id stays in
	// metadata for attribution.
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

	// One-time purchase — checkout.completed without a subscription, or an
	// explicit one_time.purchased event (the event type is authoritative,
	// even when a provider echoes a subscriptionId on the payload).
	const isOneTimePurchase =
		type === "one_time.purchased" ||
		(type === "checkout.completed" && !subscriptionId);
	// Route on the flag alone — a productId-less one-time event hits
	// handleOneTimePurchase's own warn instead of the misleading
	// "subscription event without subscriptionId" branch below.
	if (isOneTimePurchase) {
		await handleOneTimePurchase(providerId, event, userId, organizationId);
		return;
	}

	// checkout.completed with subscriptionId but no productId —
	// the subscription.created event will follow and create the purchase.
	// Skip this event to avoid creating a purchase without productId.
	if (type === "checkout.completed" && subscriptionId && !productId) {
		log.info(
			"checkout.completed with subscription, waiting for subscription.activated",
			{
				subscriptionId,
			},
		);
		return;
	}

	// Subscription events require a subscriptionId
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
		// The stored owner is authoritative — renewal/invoice events often
		// carry no user_id metadata, so fall back to the purchase row.
		// Divergent metadata of the other owner type must never merge in:
		// credit rows enforce a single owner (assertSingleOwner), so an org-owned
		// purchase keeps userId null (and vice versa).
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
		// The subscription ended (canceled, expired — an unpaid trial too):
		// its unused recurring credits go with it.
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
		// First payment cleared (Stripe `incomplete` → active after SEPA/ACH):
		// the supersede and the credit grant skipped at creation run now.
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
		// Invoice-backed events (Stripe invoice.paid / invoice.payment_failed)
		// persist an Invoice row. Runs after the purchase update and also
		// covers the protected-status early return inside it. An
		// invoice-backed event arriving before the purchase exists is skipped
		// above — the next invoice event converges the table.
		if (event.invoice) {
			await recordProviderInvoice(providerId, event.invoice, {
				userId: resolvedUserId,
				organizationId: resolvedOrganizationId,
				// Invoice.userId is required even for org-owned purchases —
				// attribution falls back to the user_id kept in the purchase's
				// checkout metadata.
				attributionUserId: extractId(
					isRecord(existing.metadata) ? existing.metadata : undefined,
					"user_id",
				),
			});
		}
		// Redelivered activation: re-attempt the recurring credit grant.
		// The original delivery may have created the purchase but failed
		// the grant (which propagates as 5xx and triggers a provider retry).
		// grantCreditsForSubscription skips meters whose balance already
		// matches, so a successful first delivery is a no-op here.
		// Protected statuses are excluded: updateExistingPurchase keeps a
		// dead subscription dead, so a late renewal/activation must not
		// top up credits on a plan the owner no longer holds.
		// An unpaid row (INCOMPLETE) gets none either.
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

	// New subscription — create the Purchase row
	if (isSubscriptionActivationType(type)) {
		await createNewSubscriptionPurchase(
			providerId,
			event,
			userId,
			organizationId,
		);
	}
}

// ─── Handlers ─────────────────────────────────────────────────────────────────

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

	// Idempotency: the provider event id is stored in
	// purchase.checkoutEventId, backed by a partial unique index on
	// (provider, checkoutEventId) — a redelivered
	// checkout.completed must not create a second Purchase. The dedup
	// lookup runs BEFORE the owner-metadata check: the stored row
	// supplies the owner when a redelivery carries none.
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
		// An ownerless purchase is rejected by assertSingleOwner and
		// useless downstream — skip instead of retrying a poisoned event.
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
			// The payment reference names this purchase in a later refund
			// or dispute (`payment.reversed`).
			metadata: event.paymentRef
				? { ...event.metadata, [PURCHASE_PAYMENT_REF_KEY]: event.paymentRef }
				: event.metadata,
			checkoutEventId: eventId,
		});
		purchaseId = purchase.id;
	} catch (err) {
		if (isUniqueViolation(err)) {
			// A concurrent redelivery won the race — treat as duplicate and
			// still attempt the grant against the winning purchase: it may
			// have committed the row but failed the grant before its 5xx.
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
			// Not the dedup race — a violation on another constraint, or no
			// eventId to attribute it. Propagate → 5xx → provider retries.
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

	// Grant top-up credits if this product is a credit package. Failures
	// propagate — dedup above makes the provider's retry safe.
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
	// Only a paid (or trialing) subscription replaces the old plan and
	// grants credits — an unpaid one (INCOMPLETE) does both once it turns
	// ACTIVE/TRIALING (see `becameActive`).
	const grants = ACTIVE_STATUSES.includes(status);

	// Cancel old active subscriptions for the same owner (upgrade scenario)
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

	// Save the provider customer ID on the org or user so the portal
	// and other customer-scoped API calls can resolve it.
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

	// Grant recurring credits for the new subscription. Failures propagate
	// so the provider retries — the redelivery path above re-attempts the
	// grant against the already-created purchase.
	if (grants) {
		await grantCreditsForSubscription(event, userId, organizationId);
	}

	await notifyPurchaseChanged(userId, organizationId);
}

/**
 * Persist a provider invoice to the `invoice` table. Keyed on
 * `<providerId>:<invoice.id>` so a redelivered invoice event refreshes
 * the row instead of duplicating it. Only fires for providers whose
 * webhooks carry an invoice object (Stripe); invoices for one-time
 * purchases are not emitted by Stripe checkout payment mode, so the
 * table effectively covers subscription invoices.
 */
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
		// Invoice.userId is a required column — without an attributable
		// user there is no valid row to write. Log rather than retry.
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
	// Protected statuses: don't let a renewal event undo a scheduled cancel
	const currentStatusLit = stored.status as PurchaseStatusLiteral;
	const isProtected = PROTECTED_STATUSES.includes(currentStatusLit);

	// A canceled subscription keeps the rest of its period only when the
	// stored row grants access for it (ACTIVE, or SCHEDULED_CANCEL inside
	// its period): a trial has no paid period, an unpaid PAST_DUE/PAUSED
	// one must not get it for free (Creem's canceled payload still carries
	// a future period end). A scheduled cancel leaves an unpaid row as is.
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

	// An older period end never overwrites a newer one (Stripe invoice.paid
	// carries the billed period, a late event an older one) — unless the
	// event switches the plan, which may shorten the period.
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
		// Keep the protected status — an activation-type event does not
		// transition terminal or user-intent states.
		log.info("keeping protected status on activation-type event", {
			purchaseId,
			currentStatus: currentStatusLit,
			eventType: event.type,
		});
		// Still update period end and product if present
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

	// Reset recurring credits on renewal. Failures propagate so the
	// provider retries — redelivery re-runs this idempotent reset.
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
 * Cancel the owner's other active subscriptions that the new activation
 * supersedes (`shouldSupersede`: plans replace each other, add-ons stack,
 * `registerSupersedePolicy` overrides).
 *
 * Provider first, then DB. When the provider cancel fails, the DB row
 * stays ACTIVE: the customer is still billed for it, and marking it
 * CANCELED would hide a live charge. The provider's own cancel webhook
 * converges the row once it is canceled there (retry, portal or by
 * hand); plan resolution meanwhile prefers the newest subscription. A
 * subscription whose provider this install cannot resolve (removed
 * after a switch) can never be canceled or reported back here — it is
 * marked CANCELED with a warning to cancel it at that provider manually.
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
			// A manual plan is never superseded by a purchase: plans merge,
			// and an admin ends a manual plan explicitly.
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

		// Cancel through the provider that owns the old subscription —
		// after a provider switch it is not the active one, and sending
		// its id to the new provider cancels nothing (or the wrong sub).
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
				// Cancel at the provider first — otherwise the customer
				// keeps getting billed for the old subscription.
				await provider.cancelSubscription(old.subscriptionId, {
					mode: "immediate",
				});
				log.info("canceled old subscription at provider", {
					oldSubscriptionId: old.subscriptionId,
					newSubscriptionId,
					provider: provider.id,
				});
			} catch (err) {
				// The cancel may have failed because the subscription is
				// already gone at the provider (Creem answers non-2xx then)
				// — that row may close. Anything else: still billed, keep
				// the row truthful.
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
			// CRITICAL: Provider cancel succeeded but DB update failed.
			// The provider's cancel webhook normally converges the row;
			// until then the DB still shows it as active.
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

/** Credit-event reason of a refund or dispute. */
const PAYMENT_REVERSED = "payment_reversed";

/**
 * A refund or dispute took the payment back (`payment.reversed`).
 * Subscription: canceled at the provider now (a refund does not stop
 * future charges), row CANCELED, unused recurring credits revoked unless
 * another subscription of the owner grants access. When the provider
 * cancel fails and the subscription still bills there, the delivery fails
 * so the provider retries. One-time purchase (by `paymentRef`): row
 * CANCELED — a lifetime plan stops granting — and the unused rest of its
 * top-up package revoked. Unknown references are logged and acked.
 */
/**
 * How long a reversal for a purchase not stored yet is retried: providers
 * do not order events, so a fast refund or dispute can arrive before the
 * checkout that creates the purchase. Older ones are acknowledged.
 */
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

/**
 * Revoke the owner's unused recurring credits — unless another of their
 * subscriptions still grants access (credit balances are per owner, not
 * per subscription).
 */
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

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * True only when the provider positively reports the subscription as
 * CANCELED/EXPIRED. No status capability, a failing lookup or any other
 * status → false (treat as still billed).
 */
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

/**
 * Product of an update event for both columns — `productId` is what plan
 * resolution reads, so a plan switch inside one subscription (Creem
 * product switch, Stripe price change) must move it with `priceId`.
 */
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
 * Whether an event revives a subscription, and whether it may:
 * - a terminal row (CANCELED, EXPIRED) leaves its status only for
 *   ACTIVE/TRIALING, and only when the provider confirms that status — a
 *   real resubscribe creates a new subscriptionId, but Creem retries a
 *   failed charge after `subscription.expired` and grants access again on
 *   `subscription.paid`/`active`. A locally canceled, superseded row stays
 *   CANCELED: the provider reports it canceled.
 * - a PAST_DUE row goes back to ACTIVE/TRIALING on subscription.updated
 *   only when the provider confirms that status — updates arrive late
 *   (provider retries, hours after the failed charge); recovery otherwise
 *   comes with a payment signal, an activation-type event (Creem
 *   subscription.paid/active, Stripe invoice.paid, Polar
 *   subscription.active).
 * Fails closed: a failed or missing lookup blocks the revival.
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
 * True when a PAST_DUE event must not downgrade the row: it grants access
 * (ACTIVE, TRIALING, or SCHEDULED_CANCEL inside its period) and the
 * provider still reports it granting. Stripe can deliver invoice.paid
 * before a delayed payment_failed, with the same or no period end —
 * without the check a paying customer loses access for a whole period.
 * Only a provider without a status lookup downgrades unchecked; a failed
 * lookup throws, so the delivery fails and the provider redelivers.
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

/** Statuses the provider reports for a subscription that still grants access. */
const GRANTING_STATUSES: PurchaseStatusLiteral[] = [
	"ACTIVE",
	"TRIALING",
	"SCHEDULED_CANCEL",
];

/** Providers already warned about a lookup they cannot make (once each). */
const unconfiguredLookupWarned = new Set<string>();

/**
 * The provider's live status; `undefined` when the provider cannot tell:
 * no status lookup, or a configuration error (missing API key — the
 * adapters throw `WebhookConfigError`; payments off) that a redelivery
 * would hit forever. Any other failed lookup (network, 5xx, timeout)
 * throws, so the delivery fails and the provider redelivers.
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

/**
 * True when an activation-type event is a real recovery signal for the
 * stored status — payment recovered from PAST_DUE or subscription resumed
 * from PAUSED. checkout.completed is excluded: on an existing purchase it
 * is a stale creation signal, not a state transition.
 */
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
 * True when an activation is a resumed scheduled cancel, not a renewal:
 * Creem answers a resume with `subscription.active` (Stripe and Polar
 * send `subscription.updated`, which is never blocked). Only an explicit
 * ACTIVE status for the stored period qualifies — a renewal moves the
 * period end — and the provider must confirm ACTIVE: a redelivered
 * activation from before the cancel looks the same. Lookup errors, a
 * provider without `getSubscriptionStatus` or any other status keep the
 * scheduled cancel.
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

/**
 * Emit a `WEBHOOK_EVENTS` event to subscribed endpoints. Best-effort:
 * a dispatch failure must not fail the provider-event mutation — the
 * billing state is authoritative, delivery problems surface in the
 * delivery worker and retries.
 */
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

/** Provider-confirmed billing changes → audit events (`billing.*`). */
const BILLING_AUDIT_EVENTS: Partial<
	Record<WebhookEventType, { id: AuditEventIdInput; target: string }>
> = {
	"invoice.paid": { id: "billing.invoice.paid", target: "purchase" },
	"subscription.created": {
		id: "billing.subscription.created",
		target: "subscription",
	},
	// A cancel the customer asked for is `billing.subscription.canceled`
	// from the API (actor: the user); the provider's confirmation is a
	// state change like any other.
	"subscription.updated": {
		id: "billing.subscription.updated",
		target: "subscription",
	},
	"subscription.canceled": {
		id: "billing.subscription.updated",
		target: "subscription",
	},
};

/** Plan and status before/after a provider-reported change. */
type BillingAuditChanges = {
	planId?: { from: string | null; to: string | null };
	status?: { from: string | null; to: string | null };
};

const planIdOf = (productId: unknown): string | null =>
	typeof productId === "string"
		? (getPlanIdForProductId(productId) ?? null)
		: null;

/**
 * Audit row for a billing change the provider reported. The provider is
 * the actor; `userId` keeps the owner of a personal purchase so it shows
 * in their own activity. Never throws.
 */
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

/**
 * Get the product/price ID of the active plan purchase for a user or
 * organization: the access-gating subscription first, else an ACTIVE
 * one-time purchase of a `billingType: "one_time"` plan (lifetime).
 * Returns null if neither exists.
 */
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

/**
 * Numeric credit grants for a plan — "unlimited" meters have no numeric
 * balance and are skipped (they are gated by plan, not by a counter).
 */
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

/**
 * Grant recurring credits when a subscription is activated.
 * Looks up the plan from the product/price ID, then grants credits
 * for all meters configured for that plan.
 */
/**
 * Meters the event's subscription leads among every plan the owner holds
 * (most generous grant per meter wins, granted once — see
 * ./credit-sources). `null` when the merge does not see the subscription:
 * its own plan applies, the single-plan rule.
 */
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

	// Find the plan ID from the product/price ID (checks runtime map + env vars)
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
		// Idempotency: activation events are redelivered on retry. Skip
		// meters whose balance already reflects this exact grant — the
		// set-absolute write would be harmless, but the ledger must not
		// record a duplicate credit_event per redelivery.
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

/**
 * Reset recurring credit balances on subscription renewal.
 * Delegates to @fuutu/credits — a single transaction that also applies
 * the new plan's grants when the product maps to a plan.
 */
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
	// Only the meters this subscription leads renew with it; a meter another
	// held plan leads keeps that plan's period. Per-seat grants renew at the
	// current seat count.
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

/**
 * Notify purchase-changed handlers for an already-stored purchase — the
 * stored owner is authoritative, same resolution as the top-up re-grant.
 */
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

/**
 * Re-attempt the top-up grant against an already-stored purchase
 * (deduplicated redelivery or a create that lost the unique race).
 * The grant is idempotent via the unique index on
 * credit_package.purchaseId — a previous delivery may have created the
 * purchase but failed the grant. The stored owner is authoritative: a
 * redelivery with divergent/missing owner metadata must grant to the
 * same owner the purchase was created for, and metadata of the other
 * owner type must never merge in (credit rows are owner-XOR).
 */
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
 * Grant top-up credits for a one-time purchase.
 *
 * Top-up detection relies on the `topup_id` echoed back in checkout
 * metadata. The grant amount and meter are re-derived from the
 * `CREDIT_TOPUPS` catalog — never from echoed metadata, which a forged
 * checkout could inflate — and the paid product must match the package's
 * configured price id. Unknown or mismatched top-ups are logged and skipped.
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
		// Not a credit top-up purchase — skip silently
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

	// The paid product must be the one configured for this package —
	// otherwise a cheap purchase echoing a bigger package's topup_id would
	// be granted the bigger amount.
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
