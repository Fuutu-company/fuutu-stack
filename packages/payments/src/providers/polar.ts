import { env } from "@fuutu/env/saas";
import { createLogger } from "@fuutu/logs";
import { Polar } from "@polar-sh/sdk";
import { AlreadyCanceledSubscription } from "@polar-sh/sdk/models/errors/alreadycanceledsubscription.js";
import {
	ConnectionError,
	RequestTimeoutError,
	UnexpectedClientError,
} from "@polar-sh/sdk/models/errors/httpclienterrors.js";
import { PolarError } from "@polar-sh/sdk/models/errors/polarerror.js";
import { SDKValidationError } from "@polar-sh/sdk/models/errors/sdkvalidationerror.js";
import { SubscriptionLocked } from "@polar-sh/sdk/models/errors/subscriptionlocked.js";
import {
	validateEvent,
	WebhookVerificationError,
} from "@polar-sh/sdk/webhooks";
import { z } from "zod";
import type {
	CancelSubscriptionOptions,
	CheckoutInput,
	CustomerInput,
	PortalInput,
	ProviderEvent,
	ProviderEventType,
	PurchaseStatusLiteral,
	SeatAwarePaymentProvider,
	SetSeatsInput,
} from "../types";
import {
	failureKindForStatus,
	ProviderRequestError,
	resolveCancelMode,
	WebhookConfigError,
	WebhookSignatureError,
} from "../types";

const log = createLogger({ scope: "payments:polar" });

/**
 * The Polar `data` fields we read, validated rather than cast. `validateEvent`
 * returns the SDK's post-transform models (camelCase, Date objects), not the
 * wire payload. Only `PARSED_POLAR_EVENT_TYPES` reach this schema.
 */
const PolarEventDataSchema = z
	.looseObject({
		id: z.string(),
		status: z.string().optional(),
		billingReason: z.string().optional(),
		cancelAtPeriodEnd: z.boolean().optional(),
		currentPeriodEnd: z.union([z.date(), z.string()]).nullish(),
		endsAt: z.union([z.date(), z.string()]).nullish(),
		subscriptionId: z.string().nullish(),
		checkoutId: z.string().nullish(),
		customerId: z.string().nullish(),
		productId: z.string().nullish(),
		// Orders can report productId=null; the product is then on the nested object.
		product: z.looseObject({ id: z.string() }).nullish(),
		// A subscription_cycle order carries the renewed period end here.
		subscription: z
			.looseObject({
				currentPeriodEnd: z.union([z.date(), z.string()]).nullish(),
			})
			.nullish(),
		seats: z.number().nullish(),
		metadata: z.record(z.string(), z.unknown()).optional(),
		// Signed and stable across redeliveries (unlike `webhook-timestamp`).
		createdAt: z.union([z.date(), z.string()]).nullish(),
		modifiedAt: z.union([z.date(), z.string()]).nullish(),
	})
	.optional();

type PolarEventData = z.infer<typeof PolarEventDataSchema>;

let _client: Polar | null = null;

// Lazy so a missing access token in dev doesn't throw at module load.
function getClient(): Polar {
	if (_client) return _client;
	if (!env.POLAR_ACCESS_TOKEN) {
		throw new WebhookConfigError(
			"[payments:polar] POLAR_ACCESS_TOKEN is not set. Configure it in @fuutu/env/saas before using Polar-backed flows.",
		);
	}
	_client = new Polar({
		accessToken: env.POLAR_ACCESS_TOKEN,
		server: env.NODE_ENV === "production" ? "production" : "sandbox",
	});
	return _client;
}

/**
 * A Polar SDK error as a typed payments error. Polar answers an already canceled
 * subscription with 403, so that is `invalid_state`; other 401/403 mean a bad
 * token. The body goes to the log only.
 */
function polarFailure(err: unknown, failure: string): unknown {
	if (
		err instanceof ConnectionError ||
		err instanceof RequestTimeoutError ||
		err instanceof UnexpectedClientError
	) {
		log.error(failure, { err: err.message });
		return new ProviderRequestError(failure, "unavailable", { cause: err });
	}
	if (!(err instanceof PolarError)) return err;
	const status = err.statusCode;
	log.error(failure, { status, type: err.name, body: err.body });
	const stateConflict =
		err instanceof AlreadyCanceledSubscription ||
		err instanceof SubscriptionLocked;
	if (!stateConflict && (status === 401 || status === 403)) {
		return new WebhookConfigError(
			`[payments:polar] ${failure}: Polar rejected the access token (HTTP ${status}). Check POLAR_ACCESS_TOKEN and the sandbox/production server.`,
		);
	}
	return new ProviderRequestError(
		failure,
		stateConflict ? "invalid_state" : failureKindForStatus(status),
		{ status, detail: err.body, cause: err },
	);
}

async function polarCall<T>(
	failure: string,
	run: (client: Polar) => Promise<T>,
): Promise<T> {
	const client = getClient();
	try {
		return await run(client);
	} catch (err) {
		throw polarFailure(err, failure);
	}
}

// Providers need absolute URLs: fail fast with a config error instead.
function requireAbsoluteUrl(
	url: string | null | undefined,
	what: string,
): string {
	if (!url) {
		throw new WebhookConfigError(
			`[payments:polar] ${what} is not configured — pass it on the input or set the matching env fallback.`,
		);
	}
	if (!/^https?:\/\//.test(url)) {
		throw new WebhookConfigError(
			`[payments:polar] ${what} must be an absolute http(s) URL, got "${url}".`,
		);
	}
	return url;
}

const toDate = (value: Date | string): Date =>
	value instanceof Date ? value : new Date(value);

/**
 * Order payloads carry no period: read the embedded subscription, else fetch it.
 * An API error propagates so Polar retries the delivery.
 */
async function resolveRenewalPeriodEnd(
	data: PolarEventData,
	subscriptionId: string,
): Promise<Date | undefined> {
	const embedded = data?.subscription?.currentPeriodEnd;
	if (embedded) return toDate(embedded);
	const subscription = await getClient().subscriptions.get({
		id: subscriptionId,
	});
	return subscription.currentPeriodEnd
		? toDate(subscription.currentPeriodEnd)
		: undefined;
}

function mapPolarStatus(status: string): PurchaseStatusLiteral {
	switch (status) {
		case "active":
			return "ACTIVE";
		case "trialing":
			return "TRIALING";
		case "past_due":
		case "unpaid":
			return "PAST_DUE";
		case "paused":
			return "PAUSED";
		case "canceled":
			return "CANCELED";
		case "incomplete_expired":
			return "EXPIRED";
		default:
			return "INCOMPLETE";
	}
}

/** `cancelAtPeriodEnd` on a live subscription reports SCHEDULED_CANCEL. */
function polarSubscriptionStatus(subscription: {
	status: string;
	cancelAtPeriodEnd?: boolean | null;
}): PurchaseStatusLiteral {
	const status = mapPolarStatus(subscription.status);
	return subscription.cancelAtPeriodEnd === true &&
		(status === "ACTIVE" || status === "TRIALING")
		? "SCHEDULED_CANCEL"
		: status;
}

/**
 * Event types whose `data` we inspect. Others are acked before the strict schema
 * runs (e.g. `benefit_grant.created` has no `id`) — a 400 would make Polar retry forever.
 */
const PARSED_POLAR_EVENT_TYPES = new Set([
	"checkout.updated",
	"order.paid",
	"order.refunded",
	"subscription.created",
	"subscription.active",
	"subscription.updated",
	"subscription.past_due",
	"subscription.paused",
	"subscription.resumed",
	"subscription.canceled",
	"subscription.uncanceled",
	"subscription.revoked",
]);

function mapPolarEventToProviderEvent(
	polarEventType: string,
	data: PolarEventData,
): ProviderEventType | null {
	switch (polarEventType) {
		// Polar never emits `checkout.completed`; `checkout.updated` → succeeded is completion.
		case "checkout.updated":
			return data?.status === "succeeded" ? "checkout.completed" : null;
		// subscription_cycle → renewal; purchase (or no subscription) → one-time purchase.
		case "order.paid":
			if (data?.billingReason === "subscription_cycle") {
				return "subscription.renewed";
			}
			// A hosted checkout already emitted checkout.completed: emitting
			// one_time.purchased too would duplicate the Purchase and double-grant credits.
			if (data?.checkoutId != null) {
				return null;
			}
			if (data?.billingReason === "purchase" || data?.subscriptionId == null) {
				return "one_time.purchased";
			}
			return null;
		// Only a full refund takes back what the order bought.
		case "order.refunded":
			return data?.status === "refunded" ? "payment.reversed" : null;
		// created fires before the first payment clears: treating it as activated would
		// cancel the existing subscription and grant credits pre-payment.
		case "subscription.created":
			return null;
		// Fires on activation and on recovery from past_due.
		case "subscription.active":
			return "subscription.activated";
		case "subscription.updated":
			return "subscription.updated";
		case "subscription.past_due":
			return "subscription.past_due";
		case "subscription.paused":
			return "subscription.paused";
		case "subscription.resumed":
			return "subscription.activated";
		case "subscription.canceled":
			return data?.cancelAtPeriodEnd === true
				? "subscription.scheduled_cancel"
				: "subscription.canceled";
		case "subscription.uncanceled":
			return "subscription.updated";
		case "subscription.revoked":
			return "subscription.expired";
		default:
			// Unmapped events are ignored, not fed into the purchase sync.
			return null;
	}
}

export const polarPaymentProvider: SeatAwarePaymentProvider = {
	id: "polar",
	ownsSeatSync: false,

	async createCheckoutLink(input: CheckoutInput) {
		// Without metadata the webhook has no owner and the sync skips it.
		const metadata: Record<string, string> = {};
		for (const [key, value] of Object.entries(input.metadata ?? {})) {
			if (value === undefined || value === null) continue;
			metadata[key] = String(value);
		}
		// Owner keys last so caller metadata can't point the webhook at another owner.
		if (input.userId) metadata.user_id = input.userId;
		if (input.organizationId) metadata.organization_id = input.organizationId;
		const successUrl = requireAbsoluteUrl(
			input.successUrl ?? env.POLAR_SUCCESS_URL,
			"checkout success URL (input.successUrl or POLAR_SUCCESS_URL)",
		);
		const checkout = await polarCall("Failed to create checkout link", (c) =>
			c.checkouts.create({
				products: [input.priceId],
				successUrl,
				externalCustomerId: input.userId ?? input.organizationId,
				seats: input.seats,
				// Without trialDays the product's own trial applies, unless trial is false.
				...(input.trialDays
					? {
							trialInterval: "day" as const,
							trialIntervalCount: input.trialDays,
						}
					: {}),
				...(input.trial === false ? { allowTrial: false } : {}),
				metadata,
			}),
		);
		return { url: checkout.url, checkoutId: checkout.id };
	},

	async createCustomerPortalLink(input: PortalInput) {
		const session = await polarCall(
			"Failed to create customer portal link",
			(c) =>
				c.customerSessions.create({
					customerId: input.customerId,
					returnUrl: input.returnUrl,
				}),
		);
		return { url: session.customerPortalUrl };
	},

	async createCustomer(input: CustomerInput) {
		const customer = await polarCall("Failed to create customer", (c) =>
			c.customers.create({
				externalId: input.userId,
				email: input.email,
				name: input.name,
			}),
		);
		return { customerId: customer.id };
	},

	async parseWebhook(request: Request): Promise<ProviderEvent[]> {
		if (!env.POLAR_WEBHOOK_SECRET) {
			throw new WebhookConfigError("POLAR_WEBHOOK_SECRET is not configured");
		}

		const body = await request.text();
		const headers: Record<string, string> = {};
		request.headers.forEach((value, key) => {
			headers[key] = value;
		});

		let event: ReturnType<typeof validateEvent>;
		try {
			event = validateEvent(body, headers, env.POLAR_WEBHOOK_SECRET);
		} catch (err) {
			if (err instanceof WebhookVerificationError) {
				throw new WebhookSignatureError(`signature: ${err.message}`);
			}
			if (err instanceof SDKValidationError) {
				// An event type this SDK version doesn't know (nested SDKValidationError) is
				// acked so Polar doesn't retry forever; a schema mismatch is malformed.
				if (err.cause instanceof SDKValidationError) {
					log.debug("ignoring polar event type unknown to SDK", {
						err: err.message,
					});
					return [];
				}
				throw new Error("Malformed webhook payload");
			}
			throw err;
		}

		if (!PARSED_POLAR_EVENT_TYPES.has(event.type)) {
			log.debug("ignoring unmapped polar event type", {
				polarEventType: event.type,
			});
			return [];
		}

		const parsed = PolarEventDataSchema.safeParse(event.data);
		if (!parsed.success) {
			throw new Error("Malformed webhook payload");
		}
		const data = parsed.data;

		const eventType = mapPolarEventToProviderEvent(event.type, data);
		if (!eventType) {
			log.debug("ignoring unmapped polar event type", {
				polarEventType: event.type,
			});
			return [];
		}

		// Never fall back to `id` for non-subscription events: it would become a bogus subscriptionId.
		const isSubscriptionPayload = event.type.startsWith("subscription.");
		const subscriptionId = isSubscriptionPayload
			? (data?.subscriptionId ?? data?.id ?? undefined)
			: (data?.subscriptionId ?? undefined);
		const eventId = headers["webhook-id"] || data?.id || undefined;

		// Names the subscription, else the one-time purchase by checkout (or order).
		if (eventType === "payment.reversed") {
			// Not `webhook-timestamp`: it is always recent, so the early-reversal retry
			// window would never run out.
			const refundedAt = data?.modifiedAt ?? data?.createdAt;
			const occurredAt = refundedAt ? toDate(refundedAt) : undefined;
			return [
				subscriptionId
					? { type: eventType, eventId, subscriptionId, occurredAt }
					: {
							type: eventType,
							eventId,
							paymentRef: data?.checkoutId ?? data?.id,
							occurredAt,
						},
			];
		}

		const providerEvent: ProviderEvent = {
			type: eventType,
			// Delivery id (dedups checkout.completed); falls back to the payload id.
			eventId,
			metadata: data?.metadata,
			subscriptionId,
			customerId: data?.customerId ?? undefined,
			productId: data?.productId ?? data?.product?.id ?? undefined,
			units:
				data?.seats && Number.isInteger(data.seats) && data.seats > 0
					? data.seats
					: undefined,
		};
		// The checkout (or order) a later order.refunded names.
		if (
			eventType === "checkout.completed" ||
			eventType === "one_time.purchased"
		) {
			providerEvent.paymentRef = data?.id;
		}

		if (isSubscriptionPayload) {
			// data.status still reports the pre-transition state, so the derived type wins.
			if (eventType === "subscription.scheduled_cancel") {
				providerEvent.status = "SCHEDULED_CANCEL";
			} else if (eventType === "subscription.expired") {
				providerEvent.status = "EXPIRED";
			} else if (data?.status) {
				providerEvent.status = polarSubscriptionStatus({
					status: data.status,
					cancelAtPeriodEnd: data.cancelAtPeriodEnd,
				});
			}
			const periodEnd = data?.currentPeriodEnd ?? data?.endsAt;
			if (periodEnd) {
				providerEvent.currentPeriodEnd = toDate(periodEnd);
			}
		} else if (eventType === "subscription.renewed" && subscriptionId) {
			providerEvent.currentPeriodEnd = await resolveRenewalPeriodEnd(
				data,
				subscriptionId,
			);
		}

		return [providerEvent];
	},

	async getSubscriptionStatus(subscriptionId: string) {
		const subscription = await polarCall(
			"Failed to get subscription status",
			(c) => c.subscriptions.get({ id: subscriptionId }),
		);
		return polarSubscriptionStatus(subscription);
	},

	async getSubscriptionSeats(subscriptionId: string) {
		const subscription = await polarCall("Failed to get subscription", (c) =>
			c.subscriptions.get({ id: subscriptionId }),
		);
		return Math.max(1, subscription.seats ?? 1);
	},

	async cancelSubscription(
		subscriptionId: string,
		options?: CancelSubscriptionOptions,
	) {
		if (resolveCancelMode(options) === "period_end") {
			await polarCall("Failed to cancel subscription", (c) =>
				c.subscriptions.update({
					id: subscriptionId,
					subscriptionUpdate: { cancelAtPeriodEnd: true },
				}),
			);
			log.info("scheduled subscription cancel", { subscriptionId });
			return;
		}
		await polarCall("Failed to cancel subscription", (c) =>
			c.subscriptions.revoke({ id: subscriptionId }),
		);
		log.info("cancelled subscription", { subscriptionId });
	},

	async resumeSubscription(subscriptionId: string) {
		await polarCall("Failed to resume subscription", (c) =>
			c.subscriptions.update({
				id: subscriptionId,
				subscriptionUpdate: { cancelAtPeriodEnd: false },
			}),
		);
		log.info("resumed subscription", { subscriptionId });
	},

	async setSubscriptionSeats({
		subscriptionId,
		seats,
		proration,
	}: SetSeatsInput) {
		// Omitted: Polar applies the organization's default.
		if (proration) {
			log.warn(
				"per-call proration ignored — Polar uses its organization setting",
				{
					subscriptionId,
					proration,
				},
			);
		}
		await polarCall("Failed to update subscription seats", (c) =>
			c.subscriptions.update({
				id: subscriptionId,
				subscriptionUpdate: { seats },
			}),
		);
		log.info("updated subscription seats", { subscriptionId, seats });
	},
};
