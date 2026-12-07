/**
 * Provider-agnostic payment interface. Provider SDKs are called directly; the
 * `Purchase` table is the source of truth, synced from webhooks. Invoices,
 * payment methods, plan changes and tax live in the provider's portal.
 * Docs: payments/how-it-works
 */

export type ProviderEventType =
	| "checkout.completed"
	| "subscription.activated"
	| "subscription.renewed"
	| "subscription.updated"
	| "subscription.past_due"
	| "subscription.paused"
	| "subscription.scheduled_cancel"
	| "subscription.canceled"
	| "subscription.expired"
	| "one_time.purchased"
	/**
	 * Full refund or dispute: the sync cancels the subscription or closes the
	 * one-time purchase and revokes unused credits. Partial refunds are not reversals.
	 */
	| "payment.reversed";

/** Normalized webhook event; `WebhookSync` maps it to `Purchase` mutations. */
export interface ProviderEvent {
	type: ProviderEventType;
	/** Provider event/delivery id; dedups one-time `checkout.completed` redeliveries. */
	eventId?: string;
	subscriptionId?: string;
	customerId?: string;
	/** Mapped to a PlanId via config. */
	productId?: string;
	/** One-time payment reference a later refund names too; matches `payment.reversed` without `subscriptionId`. */
	paymentRef?: string;
	/** Provider creation time, never a per-delivery time: a recent unmatched `payment.reversed` is retried. */
	occurredAt?: Date;
	status?: PurchaseStatusLiteral;
	currentPeriodEnd?: Date;
	/** Unit/seat count; absent leaves the stored quantity unchanged. */
	units?: number;
	/** Carries user_id / organization_id from checkout metadata. */
	metadata?: Record<string, unknown>;
	/** Set for invoice-backed events (Stripe); without it no Invoice row is written. */
	invoice?: ProviderInvoiceData;
}

/** `amount` is a major-unit decimal string ("19.00"); the provider converts from minor units. */
export interface ProviderInvoiceData {
	/** Dedup key. */
	id: string;
	url?: string;
	pdfUrl?: string;
	amount: string;
	currency?: string;
	/** "paid" | "open" | "void" | "uncollectible". */
	status: string;
	issuedAt?: Date;
	paidAt?: Date;
}

export type PurchaseStatusLiteral =
	| "ACTIVE"
	| "TRIALING"
	| "PAST_DUE"
	| "SCHEDULED_CANCEL"
	| "PAUSED"
	| "CANCELED"
	| "EXPIRED"
	| "INCOMPLETE";

export interface CheckoutInput {
	priceId: string;
	userId?: string;
	organizationId?: string;
	seats?: number;
	/** Free-trial length (`PLANS[].trialDays`); Creem ignores it — trials live on the product. */
	trialDays?: number;
	/**
	 * `false`: no trial even when the product has one (Creem: the caller picks a
	 * no-trial product, `Plan.noTrialPriceIdEnvVars`). Omitted: provider default.
	 */
	trial?: boolean;
	successUrl?: string;
	cancelUrl?: string;
	customerEmail?: string;
	metadata?: Record<string, unknown>;
}

export interface PortalInput {
	customerId: string;
	returnUrl?: string;
}

export interface CustomerInput {
	userId: string;
	email: string;
	name?: string;
	metadata?: Record<string, unknown>;
}

/**
 * "charge-immediately" settles the prorated difference now (a Stripe decrease
 * leaves account credit, not a refund); "none" bills the new count from the next
 * period. Polar ignores it.
 */
export type SeatProration = "charge-immediately" | "none";

export interface SetSeatsInput {
	subscriptionId: string;
	seats: number;
	/** Omitted: the provider default. Polar ignores it. */
	proration?: SeatProration;
}

export interface CancelSubscriptionOptions {
	/**
	 * "period_end" keeps access until the period ends and can be resumed. Omitted:
	 * `atPeriodEnd`, else now (Creem: the store's setting). Pass it when it matters.
	 */
	mode?: CancelMode;
	/** Alias of `mode: "period_end"`; `mode` wins when both are set. */
	atPeriodEnd?: boolean;
}

export type CancelMode = "immediate" | "period_end";

export type CheckoutLink = {
	url: string;
	/** Provider checkout id, to match its webhooks; custom providers may omit it. */
	checkoutId?: string;
};

/** The requested cancel mode; `undefined` leaves it to the provider default. */
export function resolveCancelMode(
	options: CancelSubscriptionOptions | undefined,
): CancelMode | undefined {
	if (options?.mode) return options.mode;
	return options?.atPeriodEnd ? "period_end" : undefined;
}

export type PaymentsWebhookHandler = (request: Request) => Promise<Response>;

export interface PaymentProvider {
	readonly id: string;
	/**
	 * The provider already syncs seats on membership changes: callers must skip
	 * their own `setSubscriptionSeats` to avoid double mutations.
	 */
	readonly ownsSeatSync?: boolean;
	/** Trials live on the provider product (Creem); `CheckoutInput.trialDays` is ignored. */
	readonly trialsOnProduct?: boolean;
	/** Canceling a trial ends it now whatever the mode (Creem has no cancel at trial end). */
	readonly cancelEndsTrial?: boolean;

	createCheckoutLink(input: CheckoutInput): Promise<CheckoutLink>;

	createCustomerPortalLink(input: PortalInput): Promise<{ url: string }>;

	/** Called on signup; the id is stored in `User.paymentsCustomerId`. */
	createCustomer(input: CustomerInput): Promise<{ customerId: string }>;

	cancelSubscription(
		subscriptionId: string,
		options?: CancelSubscriptionOptions,
	): Promise<void>;

	/** Undo a period-end cancel; without it `payments.subscription.resume` is NOT_IMPLEMENTED. */
	resumeSubscription?(subscriptionId: string): Promise<void>;

	/**
	 * Lets the sync tell "already canceled" from a transient failure after a failed
	 * `cancelSubscription`. Throw when the lookup itself fails.
	 */
	getSubscriptionStatus?(
		subscriptionId: string,
	): Promise<PurchaseStatusLiteral>;

	/**
	 * Verify the signature and parse the request into normalized events. Must not
	 * write to the DB. Throw typed errors: `WebhookSignatureError` → 401,
	 * `WebhookConfigError` → 500, `PaymentsDisabledError` → 501, else 400.
	 */
	parseWebhook(request: Request): Promise<ProviderEvent[]>;
}

export interface SeatAwarePaymentProvider extends PaymentProvider {
	setSubscriptionSeats(input: SetSeatsInput): Promise<void>;
	/**
	 * Seats the provider bills right now (not called by the kit). Throws when the
	 * lookup fails or the provider reports no count.
	 */
	getSubscriptionSeats?(subscriptionId: string): Promise<number>;
}

export function isSeatAware(
	provider: PaymentProvider,
): provider is SeatAwarePaymentProvider {
	return (
		typeof (provider as SeatAwarePaymentProvider).setSubscriptionSeats ===
		"function"
	);
}

// Typed errors let shared layers map failures by `instanceof`, not message text.

/** Payments are disabled (noop provider). HTTP 501 at the webhook. */
export class PaymentsDisabledError extends Error {
	constructor(message?: string) {
		super(message);
		this.name = "PaymentsDisabledError";
	}
}

/** Webhook signature verification failed. HTTP 401. */
export class WebhookSignatureError extends Error {
	constructor(message?: string) {
		super(message);
		this.name = "WebhookSignatureError";
	}
}

/** Webhook misconfigured on our side (missing secret or API key). HTTP 500 so the provider retries after the fix. */
export class WebhookConfigError extends Error {
	constructor(message?: string) {
		super(message);
		this.name = "WebhookConfigError";
	}
}

/**
 * Why a provider call failed: "not_found" (e.g. an id from another mode),
 * "invalid_state" (e.g. already canceled), "rejected", or "unavailable"
 * (5xx, 429, network — nothing changed). A rejected API key throws `WebhookConfigError`.
 */
export type ProviderFailureKind =
	| "not_found"
	| "invalid_state"
	| "rejected"
	| "unavailable";

/** A provider call failed; `detail` holds the provider's messages for logs only — never show it to users. */
export class ProviderRequestError extends Error {
	readonly kind: ProviderFailureKind;
	readonly status: number | undefined;
	readonly detail: string | undefined;
	constructor(
		message: string,
		kind: ProviderFailureKind,
		options: { status?: number; detail?: string; cause?: unknown } = {},
	) {
		super(message, { cause: options.cause });
		this.name = "ProviderRequestError";
		this.kind = kind;
		this.status = options.status;
		this.detail = options.detail;
	}
}

/** By name and kind, so it also holds across bundles (see CheckoutRejectedError). */
export function isProviderRequestError(
	err: unknown,
): err is ProviderRequestError {
	return (
		err instanceof Error &&
		err.name === "ProviderRequestError" &&
		typeof (err as { kind?: unknown }).kind === "string"
	);
}

/** Maps an HTTP status other than 401/403 to a failure kind; providers refine it with the body. */
export function failureKindForStatus(
	status: number | undefined,
): ProviderFailureKind {
	if (status === 404) return "not_found";
	if (status === 409) return "invalid_state";
	if (!status || status === 429 || status >= 500) return "unavailable";
	return "rejected";
}

const CHECKOUT_REJECTED = Symbol.for("fuutu.payments.CheckoutRejectedError");

/**
 * A checkout guard refused the checkout. `reason` is an app-defined code sent to
 * the client as `PRECONDITION_FAILED`, so it must not carry secrets.
 */
export class CheckoutRejectedError extends Error {
	readonly reason: string;
	readonly [CHECKOUT_REJECTED] = true;
	constructor(reason: string, message?: string) {
		super(message ?? `Checkout rejected: ${reason}`);
		this.name = "CheckoutRejectedError";
		this.reason = reason;
	}

	/**
	 * Guards are registered and run in different Next.js bundles, so `instanceof`
	 * checks a global brand, not class identity.
	 */
	static [Symbol.hasInstance](value: unknown): boolean {
		// biome-ignore lint/complexity/noThisInStatic: `this` is the class `instanceof` asks about — a subclass must not match by the shared brand.
		if (this !== CheckoutRejectedError) {
			// biome-ignore lint/complexity/noThisInStatic: as above.
			return Function.prototype[Symbol.hasInstance].call(this, value);
		}
		return (
			typeof value === "object" &&
			value !== null &&
			(value as { [CHECKOUT_REJECTED]?: unknown })[CHECKOUT_REJECTED] === true
		);
	}
}
