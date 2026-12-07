import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "@fuutu/env/saas";
import { createLogger } from "@fuutu/logs";
import { z } from "zod";
import { type CreemUpdateBehavior, paymentsConfig } from "../config";
import type {
	CancelMode,
	CancelSubscriptionOptions,
	CheckoutInput,
	CustomerInput,
	PortalInput,
	ProviderEvent,
	ProviderEventType,
	PurchaseStatusLiteral,
	SeatAwarePaymentProvider,
	SeatProration,
	SetSeatsInput,
} from "../types";
import {
	failureKindForStatus,
	ProviderRequestError,
	resolveCancelMode,
	WebhookConfigError,
	WebhookSignatureError,
} from "../types";

const log = createLogger({ scope: "payments:creem" });

// Fail fast instead of sending an empty `x-api-key`.
function getApiKey(): string {
	if (!env.CREEM_API_KEY) {
		throw new WebhookConfigError(
			"[payments:creem] CREEM_API_KEY is not set. Configure it in @fuutu/env/saas before using Creem-backed flows.",
		);
	}
	return env.CREEM_API_KEY;
}

/** A hanging Creem API must not stall the request. */
const CREEM_TIMEOUT_MS = 10_000;

async function creemFetch(path: string, init: RequestInit = {}) {
	const baseUrl = env.CREEM_TEST_MODE
		? "https://test-api.creem.io/v1"
		: "https://api.creem.io/v1";

	const url = `${baseUrl}${path}`;
	const apiKey = getApiKey();

	try {
		return await fetch(url, {
			...init,
			signal: init.signal ?? AbortSignal.timeout(CREEM_TIMEOUT_MS),
			headers: {
				"x-api-key": apiKey,
				"Content-Type": "application/json",
				...init.headers,
			},
		});
	} catch (cause) {
		log.error("Creem could not be reached", { path, err: String(cause) });
		throw new ProviderRequestError(
			"Creem could not be reached",
			"unavailable",
			{ cause },
		);
	}
}

// Fail fast with a config error instead of sending a relative or missing URL.
function requireAbsoluteUrl(
	url: string | null | undefined,
	what: string,
): string {
	if (!url) {
		throw new WebhookConfigError(
			`[payments:creem] ${what} is not configured — pass it on the input or set NEXT_PUBLIC_SAAS_URL.`,
		);
	}
	if (!/^https?:\/\//.test(url)) {
		throw new WebhookConfigError(
			`[payments:creem] ${what} must be an absolute http(s) URL, got "${url}".`,
		);
	}
	return url;
}

const CREEM_CANCEL_MODE = {
	immediate: "immediate",
	period_end: "scheduled",
} as const satisfies Record<CancelMode, string>;

const CREEM_PRORATION = {
	"charge-immediately": "proration-charge-immediately",
	none: "proration-none",
} as const satisfies Record<SeatProration, CreemUpdateBehavior>;

function mapCreemStatus(status: string): PurchaseStatusLiteral {
	switch (status) {
		case "active":
			return "ACTIVE";
		case "trialing":
			return "TRIALING";
		case "past_due":
		// Final payment failure; Creem says to treat it like past_due.
		case "unpaid":
			return "PAST_DUE";
		case "scheduled_cancel":
			return "SCHEDULED_CANCEL";
		case "paused":
			return "PAUSED";
		case "canceled":
			return "CANCELED";
		case "expired":
			return "EXPIRED";
		default:
			return "INCOMPLETE";
	}
}

function mapCreemEvent(eventType: string): ProviderEventType | null {
	switch (eventType) {
		case "checkout.completed":
			return "checkout.completed";
		case "subscription.active":
			return "subscription.activated";
		case "subscription.paid":
			return "subscription.renewed";
		case "subscription.update":
			return "subscription.updated";
		case "subscription.past_due":
		case "subscription.unpaid":
			return "subscription.past_due";
		case "subscription.paused":
			return "subscription.paused";
		case "subscription.scheduled_cancel":
			return "subscription.scheduled_cancel";
		case "subscription.canceled":
			return "subscription.canceled";
		case "subscription.expired":
			return "subscription.expired";
		case "subscription.trialing":
			return "subscription.activated";
		default:
			return null;
	}
}

const creemWebhookSchema = z.object({
	id: z.string().optional(),
	eventType: z.string(),
	// Unix milliseconds.
	created_at: z.number().optional(),
	object: z.object({
		id: z.string().optional(),
		customer: z
			.union([
				z.string(),
				z.object({ id: z.string(), email: z.string().optional() }),
			])
			.optional(),
		product: z.object({ id: z.string() }).optional(),
		status: z.string().optional(),
		current_period_end_date: z.string().optional(),
		metadata: z.record(z.string(), z.unknown()).optional(),
		subscription: z.union([z.string(), z.object({ id: z.string() })]).nullish(),
		// Top level on checkouts, `items[]` on subscriptions, the embedded `checkout` on renewals.
		units: z.number().optional(),
		items: z.array(z.object({ units: z.number().optional() })).optional(),
		checkout: z
			.union([
				z.string(),
				z.object({
					id: z.string().optional(),
					units: z.number().optional(),
				}),
			])
			.nullish(),
		refund_amount: z.number().nullish(),
		transaction: z
			.union([
				z.string(),
				z.object({
					amount_paid: z.number().nullish(),
					status: z.string().nullish(),
				}),
			])
			.nullish(),
	}),
});

type CreemObject = z.infer<typeof creemWebhookSchema>["object"];

function refId(
	value: string | { id?: string } | null | undefined,
): string | undefined {
	if (!value) return undefined;
	return typeof value === "string" ? value : value.id;
}

const REVERSED_TRANSACTION = new Set(["refunded", "chargedBack"]);

/** Without a full-refund status or amount it may be partial — not a reversal. */
function isFullRefund(object: CreemObject): boolean {
	const transaction =
		typeof object.transaction === "object" ? object.transaction : null;
	if (transaction?.status && REVERSED_TRANSACTION.has(transaction.status)) {
		return true;
	}
	return (
		object.refund_amount != null &&
		transaction?.amount_paid != null &&
		object.refund_amount >= transaction.amount_paid
	);
}

function toUnits(value: number | undefined): number | undefined {
	return value !== undefined && Number.isInteger(value) && value > 0
		? value
		: undefined;
}

function getCustomerId(
	customer: string | { id: string; email?: string } | undefined,
): string | undefined {
	if (typeof customer === "string") {
		return customer;
	}
	return customer?.id;
}

const CreemCheckoutResponseSchema = z.object({
	id: z.string().optional(),
	checkout_url: z.string(),
});
const CreemPortalResponseSchema = z.object({
	customer_portal_link: z.string(),
});
const CreemCustomerResponseSchema = z.object({ id: z.string() });
const CreemSubscriptionResponseSchema = z.object({
	product: z.union([z.string(), z.object({ id: z.string() })]).optional(),
	items: z
		.array(
			z.object({
				id: z.string(),
				product_id: z.string().nullish(),
				price_id: z.string().nullish(),
				units: z.number().int().nullish(),
			}),
		)
		.optional(),
});

const ErrorBodySchema = z.record(z.string(), z.unknown());

/** Never throws. */
async function readErrorBody(response: Response) {
	const parsed = ErrorBodySchema.safeParse(
		await response.json().catch(() => null),
	);
	return parsed.success ? parsed.data : { raw: "unparseable" };
}

function errorMessages(body: Record<string, unknown>): string {
	const { message } = body;
	if (typeof message === "string") return message;
	if (Array.isArray(message)) {
		return message.filter((m) => typeof m === "string").join("; ");
	}
	return "";
}

// Creem answers an unknown id with 404 or 400 "… does not exist", and a
// refused state change with 400 "… in state: x".
const NOT_FOUND = /does not exist|not found/i;
const INVALID_STATE =
	/\bin (state|status)\b|cannot (be )?(cancel|resume|update|pause)/i;

/**
 * 401/403 is our configuration (bad key); anything else becomes a
 * `ProviderRequestError`. Creem's messages go to the log and `detail` only.
 */
async function creemFailure(
	response: Response,
	failure: string,
): Promise<Error> {
	const body = await readErrorBody(response);
	const status = response.status;
	log.error(failure, { status, ...body });
	if (status === 401 || status === 403) {
		return new WebhookConfigError(
			`[payments:creem] ${failure}: Creem rejected the API key (HTTP ${status}). Check CREEM_API_KEY and CREEM_TEST_MODE.`,
		);
	}
	const detail = errorMessages(body);
	const byStatus = failureKindForStatus(status);
	const kind =
		byStatus === "unavailable"
			? byStatus
			: NOT_FOUND.test(detail)
				? "not_found"
				: byStatus === "rejected" && INVALID_STATE.test(detail)
					? "invalid_state"
					: byStatus;
	return new ProviderRequestError(failure, kind, {
		status,
		detail: detail || undefined,
	});
}

/** Fails closed on an unexpected shape. */
async function parseCreemResponse<T extends z.ZodType>(
	response: Response,
	schema: T,
	failure: string,
): Promise<z.infer<T>> {
	const parsed = schema.safeParse(await response.json());
	if (!parsed.success) {
		throw new Error(failure);
	}
	return parsed.data;
}

export const creemPaymentProvider: SeatAwarePaymentProvider = {
	id: "creem",
	ownsSeatSync: false,
	trialsOnProduct: true,
	// Creem cancels a trial right away, even in "scheduled" mode.
	cancelEndsTrial: true,

	async createCheckoutLink(input: CheckoutInput) {
		// Creem's checkout API has no cancel_url or trial parameter: `cancelUrl` and
		// `trialDays` are ignored (configure trials on the Creem product).
		const response = await creemFetch("/checkouts", {
			method: "POST",
			body: JSON.stringify({
				product_id: input.priceId,
				units: input.seats ?? 1,
				success_url: requireAbsoluteUrl(
					input.successUrl ?? env.NEXT_PUBLIC_SAAS_URL,
					"checkout success URL (input.successUrl or NEXT_PUBLIC_SAAS_URL)",
				),
				metadata: {
					// Owner keys last: caller metadata must not override the billing owner.
					...input.metadata,
					organization_id: input.organizationId || null,
					user_id: input.userId || null,
				},
				customer: {
					email: input.customerEmail,
				},
			}),
		});

		if (!response.ok) {
			throw await creemFailure(response, "Failed to create checkout link");
		}

		const { id, checkout_url } = await parseCreemResponse(
			response,
			CreemCheckoutResponseSchema,
			"Failed to create checkout link",
		);
		return { url: checkout_url, ...(id ? { checkoutId: id } : {}) };
	},

	async createCustomerPortalLink(input: PortalInput) {
		const response = await creemFetch("/customers/billing", {
			method: "POST",
			body: JSON.stringify({
				customer_id: input.customerId,
			}),
		});

		if (!response.ok) {
			throw await creemFailure(
				response,
				"Failed to create customer portal link",
			);
		}

		const { customer_portal_link } = await parseCreemResponse(
			response,
			CreemPortalResponseSchema,
			"Failed to create customer portal link",
		);
		return { url: customer_portal_link };
	},

	async createCustomer(input: CustomerInput) {
		const response = await creemFetch("/customers", {
			method: "POST",
			body: JSON.stringify({
				email: input.email,
				name: input.name,
				metadata: {
					...input.metadata,
					user_id: input.userId,
				},
			}),
		});

		if (!response.ok) {
			throw await creemFailure(response, "Failed to create customer");
		}

		const { id } = await parseCreemResponse(
			response,
			CreemCustomerResponseSchema,
			"Failed to create customer",
		);
		return { customerId: id };
	},

	async cancelSubscription(
		subscriptionId: string,
		options?: CancelSubscriptionOptions,
	) {
		// Without a mode Creem applies the store's default.
		const mode = resolveCancelMode(options);
		const response = await creemFetch(
			`/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`,
			{
				method: "POST",
				...(mode && {
					body: JSON.stringify({ mode: CREEM_CANCEL_MODE[mode] }),
				}),
			},
		);

		if (!response.ok) {
			throw await creemFailure(response, "Failed to cancel subscription");
		}
	},

	async resumeSubscription(subscriptionId: string) {
		const response = await creemFetch(
			`/subscriptions/${encodeURIComponent(subscriptionId)}/resume`,
			{ method: "POST" },
		);

		if (!response.ok) {
			throw await creemFailure(response, "Failed to resume subscription");
		}
	},

	async getSubscriptionStatus(subscriptionId: string) {
		const response = await creemFetch(
			`/subscriptions?subscription_id=${encodeURIComponent(subscriptionId)}`,
			{ method: "GET" },
		);
		if (!response.ok) {
			throw await creemFailure(response, "Failed to get subscription status");
		}
		const { status } = await parseCreemResponse(
			response,
			z.object({ status: z.string() }),
			"Failed to get subscription status",
		);
		return mapCreemStatus(status);
	},

	async parseWebhook(request: Request) {
		const signature = request.headers.get("creem-signature");

		if (!signature) {
			throw new WebhookSignatureError("Missing signature");
		}

		const bodyText = await request.text();
		const webhookSecret = env.CREEM_WEBHOOK_SECRET;
		if (!webhookSecret) {
			throw new WebhookConfigError("Missing webhook secret");
		}
		const computedSignature = createHmac("sha256", webhookSecret)
			.update(bodyText)
			.digest("hex");

		// Timing-safe comparison.
		const computedBuffer = Buffer.from(computedSignature, "utf8");
		const receivedBuffer = Buffer.from(signature, "utf8");
		if (
			computedBuffer.length !== receivedBuffer.length ||
			!timingSafeEqual(computedBuffer, receivedBuffer)
		) {
			throw new WebhookSignatureError("Invalid signature");
		}

		// A signed non-JSON body is malformed (→ 400), not inauthentic.
		let bodyJson: unknown;
		try {
			bodyJson = JSON.parse(bodyText);
		} catch {
			throw new Error("Malformed webhook payload");
		}
		const parsed = creemWebhookSchema.safeParse(bodyJson);
		if (!parsed.success) {
			throw new Error("Malformed webhook payload");
		}
		const payload = parsed.data;
		const eventType = payload.eventType;

		// A dispute or full refund reverses the subscription, else the one-time checkout.
		if (eventType === "dispute.created" || eventType === "refund.created") {
			const object = payload.object;
			if (eventType === "refund.created" && !isFullRefund(object)) {
				log.info("partial or unclassified refund — not a reversal", {
					eventId: payload.id,
				});
				return [];
			}
			const eventId = payload.id ?? object.id;
			const occurredAt =
				payload.created_at === undefined
					? undefined
					: new Date(payload.created_at);
			const subscriptionId = refId(object.subscription);
			if (subscriptionId) {
				return [
					{ type: "payment.reversed", eventId, subscriptionId, occurredAt },
				];
			}
			const paymentRef = refId(object.checkout);
			return paymentRef
				? [{ type: "payment.reversed", eventId, paymentRef, occurredAt }]
				: [];
		}

		const mappedType = mapCreemEvent(eventType);

		if (!mappedType) {
			return [];
		}

		const object = payload.object;

		// Subscription events handle a checkout that created a subscription.
		if (eventType === "checkout.completed" && refId(object.subscription)) {
			return [];
		}

		const customerId = getCustomerId(object.customer);
		// One-time checkouts: object.id is the checkout id. As a subscriptionId the
		// sync would cancel existing subscriptions and skip the top-up grant.
		const isOneTimeCheckout =
			eventType === "checkout.completed" && !refId(object.subscription);
		const subscriptionId = isOneTimeCheckout ? undefined : object.id;
		const productId = object.product?.id;
		const status = object.status ? mapCreemStatus(object.status) : undefined;
		const currentPeriodEnd = object.current_period_end_date
			? new Date(object.current_period_end_date)
			: undefined;

		const event: ProviderEvent = {
			type: mappedType,
			// Falls back to the checkout id when Creem omits the envelope id.
			eventId: payload.id ?? object.id,
			subscriptionId,
			customerId,
			productId,
			status,
			currentPeriodEnd,
			units: toUnits(
				object.units ??
					object.items?.[0]?.units ??
					(typeof object.checkout === "object"
						? object.checkout?.units
						: undefined),
			),
			metadata: object.metadata,
			// Names a one-time purchase in a later refund.
			...(isOneTimeCheckout && object.id ? { paymentRef: object.id } : {}),
		};

		return [event];
	},

	async getSubscriptionSeats(subscriptionId: string) {
		const response = await creemFetch(
			`/subscriptions?subscription_id=${encodeURIComponent(subscriptionId)}`,
			{ method: "GET" },
		);
		if (!response.ok) {
			throw await creemFailure(response, "Failed to get subscription");
		}
		const { items } = await parseCreemResponse(
			response,
			CreemSubscriptionResponseSchema,
			"Failed to get subscription",
		);
		const units = items?.[0]?.units;
		if (units == null || units < 1) {
			throw new Error("Creem subscription item has no unit count");
		}
		return units;
	},

	async setSubscriptionSeats(input: SetSeatsInput) {
		const { subscriptionId, seats, proration } = input;

		const getResponse = await creemFetch(
			`/subscriptions?subscription_id=${encodeURIComponent(subscriptionId)}`,
			{
				method: "GET",
			},
		);

		if (!getResponse.ok) {
			throw await creemFailure(getResponse, "Failed to get subscription");
		}

		const { items, product } = await parseCreemResponse(
			getResponse,
			CreemSubscriptionResponseSchema,
			"Failed to get subscription",
		);

		if (!items || items.length === 0) {
			throw new Error("No subscription items found");
		}

		const firstItem = items[0];
		if (!firstItem) {
			throw new Error("No subscription items found");
		}

		// Creem needs the item's price or product id, else 404.
		const subscriptionProductId =
			typeof product === "string" ? product : product?.id;
		const itemRef = firstItem.price_id
			? { price_id: firstItem.price_id }
			: firstItem.product_id
				? { product_id: firstItem.product_id }
				: subscriptionProductId
					? { product_id: subscriptionProductId }
					: null;
		if (!itemRef) {
			throw new Error(
				"Creem subscription item has no product or price — cannot update seats",
			);
		}

		const updateResponse = await creemFetch(
			`/subscriptions/${encodeURIComponent(subscriptionId)}`,
			{
				method: "POST",
				body: JSON.stringify({
					items: [{ id: firstItem.id, ...itemRef, units: seats }],
					update_behavior: proration
						? CREEM_PRORATION[proration]
						: paymentsConfig.creemUpdateBehavior,
				}),
			},
		);

		if (!updateResponse.ok) {
			throw await creemFailure(
				updateResponse,
				"Failed to update subscription seats",
			);
		}
	},
};
