/**
 * Payments configuration: `paymentsConfig` (provider), `PLANS`, `LIMITS` and
 * `CREDITS`. Provider price ids live in env vars (sandbox and production differ).
 * Docs: payments/plans-limits
 */

import { config } from "@fuutu/config";
import { createLogger } from "@fuutu/logs";
import type { PaymentProvider } from "./types";

const log = createLogger({ scope: "payments" });

// Other providers: `provider: "custom"` + `paymentsConfig.customProvider`.

export type PaymentProviderId =
	| "polar"
	| "stripe"
	| "creem"
	| "custom"
	| "noop";

export type BillingAttachedTo = "user" | "organization";

/**
 * "members": the provider's seat quantity follows the org member count.
 * "none": membership never touches it — the app manages seats.
 */
export type SeatSyncMode = "members" | "none";

/** Creem `update_behavior` for seat changes; the kit always sends one explicitly. */
export type CreemUpdateBehavior =
	| "proration-charge-immediately"
	| "proration-none";

export interface PaymentsConfig {
	provider: PaymentProviderId;
	/** Derived from organizationsMode. */
	billingAttachedTo: BillingAttachedTo;
	/** Gate every protected route behind an active paid plan. */
	requireActiveSubscription: boolean;
	/** Derived from config.features.credits; when false the credit UI is hidden. */
	creditsEnabled: boolean;
	/** Your `PaymentProvider` implementation; used only when `provider === "custom"`. Docs: payments/providers/custom */
	customProvider?: PaymentProvider;
	/** Default "members". */
	seatSync: SeatSyncMode;
	/** Where seat-limit prompts send the user. Default: the org's billing page. */
	seatUpgradeUrl?: (orgSlug: string) => string;
	/** Default "proration-charge-immediately". */
	creemUpdateBehavior: CreemUpdateBehavior;
	/** "orgAdmins" (default): admins see every member; "self": only oneself; "off": hidden. */
	memberUsageVisibility: MemberUsageVisibility;
	/** Optional module: system admins assign plans by hand. Off by default. Docs: payments/manual-billing */
	manualBilling: ManualBillingConfig;
}

export type MemberUsageVisibility = "orgAdmins" | "self" | "off";

export interface ManualBillingConfig {
	enabled: boolean;
	/** Days before a timed manual plan ends that its owner is reminded. */
	reminderDays: number;
	notificationChannels: readonly ("in-app" | "email")[];
}

/** `Purchase.provider` of an admin-assigned plan; never a payment provider. */
export const MANUAL_PROVIDER_ID = "manual";

const MANUAL_PRICE_PREFIX = "manual:";

export function manualPriceId(planId: PlanId): string {
	return `${MANUAL_PRICE_PREFIX}${planId}`;
}

/** Null for any other price or an unknown plan. */
export function planIdOfManualPrice(priceId: string): PlanId | null {
	if (!priceId.startsWith(MANUAL_PRICE_PREFIX)) return null;
	const planId = priceId.slice(MANUAL_PRICE_PREFIX.length);
	return Object.hasOwn(PLANS, planId) ? (planId as PlanId) : null;
}

export const paymentsConfig: PaymentsConfig = {
	// Edit to switch provider ("polar", "stripe", "creem", "custom", "noop").
	// Runtime overrides go through `setPaymentProvider()`; `config.features.payments`
	// is the master off-switch.
	// `!== true`: the flag is a literal type, so `=== false` fails TS2367.
	provider: config.features.payments !== true ? "noop" : "creem",
	billingAttachedTo:
		config.features.organizationsMode !== "off" ? "organization" : "user",
	requireActiveSubscription: false,
	creditsEnabled: config.features.credits ?? true,
	seatSync: "members",
	creemUpdateBehavior: "proration-charge-immediately",
	memberUsageVisibility: "orgAdmins",
	manualBilling: {
		enabled: false,
		reminderDays: 7,
		notificationChannels: ["in-app"],
	},
};

export function getSeatUpgradeUrl(orgSlug: string): string {
	return (
		paymentsConfig.seatUpgradeUrl?.(orgSlug) ??
		`/organizations/${encodeURIComponent(orgSlug)}/settings/billing`
	);
}

/** Personal credits exist unless organizations are "forced" (org-only billing). */
export function personalCreditsEnabled(): boolean {
	return (
		paymentsConfig.creditsEnabled &&
		config.features.organizationsMode !== "forced"
	);
}

export function isPaymentsEnabled(): boolean {
	return paymentsConfig.provider !== "noop";
}

/**
 * Override the provider at server startup (`PAYMENTS_PROVIDER`). Never from
 * client components; a no-op with a warning when payments are off.
 */
export function setPaymentProvider(provider: PaymentProviderId): void {
	if (config.features.payments !== true) {
		log.warn(
			`setPaymentProvider("${provider}") ignored — config.features.payments is false`,
		);
		return;
	}
	paymentsConfig.provider = provider;
}

// Top-ups never expire. Each package needs
// `credits.topup.packages.<id>.{label,description}` in every locale.

export interface CreditTopupPackage {
	id: string;
	meterKey: string;
	amount: number;
	displayPrice: string;
	priceIdEnvVar: string;
	popular?: boolean;
}

export const CREDIT_TOPUPS: CreditTopupPackage[] = [
	{
		id: "ai_tokens_100k",
		meterKey: "ai_tokens",
		amount: 100_000,
		displayPrice: "$10",
		priceIdEnvVar: "CREDITS_AI_TOKENS_100K_PRICE_ID",
		popular: true,
	},
	{
		id: "ai_tokens_500k",
		meterKey: "ai_tokens",
		amount: 500_000,
		displayPrice: "$40",
		priceIdEnvVar: "CREDITS_AI_TOKENS_500K_PRICE_ID",
	},
	{
		id: "api_calls_50k",
		meterKey: "api_calls",
		amount: 50_000,
		displayPrice: "$5",
		priceIdEnvVar: "CREDITS_API_CALLS_50K_PRICE_ID",
	},
];

// getCreditTopupPriceId lives in ./config.server (needs env access).

/**
 * The one currency every plan is charged in. `displayPrice` strings and the
 * provider prices must match it.
 */
export const BILLING_CURRENCY = "usd";

export type PlanId = "free" | "pro" | "enterprise";

/** -1 = custom price (no checkout), 0 = free */
export type PlanAmount = number;

export interface Plan {
	/** Drives FEATURE_CATALOG gating (see TIER_ORDER). */
	tier?: PlanTier;
	/** Cents (1900 = $19.00). 0 = free, -1 = custom. */
	amount: PlanAmount;
	currency: string;
	billingType: "free" | "subscription" | "one_time" | "custom";
	interval?: "month" | "year";
	trialDays?: number;
	/** Checkout passes the current member count. */
	seatBased?: boolean;
	/**
	 * Add-on of another plan: a separate subscription that stacks with its base.
	 * Checkout requires an active base; an add-on alone grants no plan. The kit
	 * does NOT cancel add-ons when the base ends — do it in
	 * `registerSupersedePolicy` or an `onPurchaseChanged` handler.
	 * Docs: payments/plans-limits
	 */
	addonOf?: PlanId;
	displayPrice: string;
	/** Shown when the billing toggle is yearly. */
	yearlyDisplayPrice?: string;
	/** Cents of the yearly price; set with `yearlyDisplayPrice`. */
	yearlyAmount?: number;
	showPriceSuffix?: boolean;
	yearlyShowPriceSuffix?: boolean;
	/** Pick one. */
	highlight?: boolean;
	showInSaas: boolean;
	showInMarketing: boolean;
	saasCtaDisabled?: boolean;
	/** Default: the sign-up link. */
	marketingCtaHref?: string;
	/** Injected at runtime from env vars; maps subscriptions back to plan ids. */
	productId?: string;
	/** Env var names of the provider price per interval; a checkoutable plan without one fails closed. */
	priceIdEnvVars?: { month?: string; year?: string };
	/**
	 * Default: one trial per plan for the billing owner and the checkout user.
	 * `false`: a trial on every checkout. Finer rules: `registerTrialEligibilityPolicy`.
	 */
	trialOnce?: boolean;
	/** Products without the trial, for providers whose trials live on the product (Creem). */
	noTrialPriceIdEnvVars?: { month?: string; year?: string };
	/**
	 * `purchase`: owner kinds that may buy it (`[]` on a paid plan = assign-only).
	 * `assign`: owner kinds a system admin may assign it to. See `getPlanAudience`.
	 */
	audience?: PlanAudience;
}

export interface PlanAudience {
	purchase?: readonly BillingAttachedTo[];
	assign?: readonly BillingAttachedTo[];
}

export const PLANS = {
	free: {
		tier: "free",
		amount: 0,
		currency: BILLING_CURRENCY,
		billingType: "free",
		displayPrice: "$0",
		showPriceSuffix: true,
		showInSaas: true,
		showInMarketing: true,
		saasCtaDisabled: true,
		seatBased: undefined,
	},
	pro: {
		tier: "pro",
		amount: 1900,
		currency: BILLING_CURRENCY,
		billingType: "subscription",
		interval: "month",
		trialDays: 14,
		seatBased: true,
		displayPrice: "$19",
		yearlyDisplayPrice: "$190",
		yearlyAmount: 19000,
		showPriceSuffix: true,
		yearlyShowPriceSuffix: true,
		highlight: true,
		showInSaas: true,
		showInMarketing: true,
		priceIdEnvVars: {
			month: "PAYMENTS_PRO_PRICE_ID",
			year: "PAYMENTS_PRO_YEARLY_PRICE_ID",
		},
	},
	enterprise: {
		tier: "enterprise",
		amount: -1,
		currency: BILLING_CURRENCY,
		billingType: "custom",
		displayPrice: "—",
		showInSaas: true,
		showInMarketing: true,
		seatBased: undefined,
		marketingCtaHref: "mailto:license@fuutustack.com",
	},
} as const satisfies Record<PlanId, Plan>;

/** Per-plan caps: a number, "unlimited", or false (not on this plan). Enforced server-side and shown in pricing. */
export type LimitValue = number | "unlimited" | false;

export interface PlanLimits {
	organizations: LimitValue;
	membersPerOrg: LimitValue;
	apiKeys: LimitValue;
	webhooks: LimitValue;
	storageMb: LimitValue;
	auditLogDays: LimitValue;
}

export const LIMITS = {
	free: {
		// Orgs a user may OWN — an abuse cap, not a billing gate.
		organizations: 5,
		membersPerOrg: 5,
		apiKeys: 2,
		webhooks: false,
		storageMb: 500,
		auditLogDays: false,
	},
	pro: {
		organizations: 10,
		membersPerOrg: 50,
		apiKeys: "unlimited",
		webhooks: 10,
		storageMb: 50_000,
		auditLogDays: 30,
	},
	enterprise: {
		organizations: "unlimited",
		membersPerOrg: "unlimited",
		apiKeys: "unlimited",
		webhooks: "unlimited",
		storageMb: "unlimited",
		auditLogDays: "unlimited",
	},
} as const satisfies Record<PlanId, PlanLimits>;

/** An amount, "unlimited", or `{ perSeat }` × seats (billed seats, else members; 1 personally). */
export type CreditGrant = LimitValue | { perSeat: number };

/** Recurring per-plan credit grants, reset each period. Missing or 0 = none. */
export const CREDITS: Record<PlanId, Record<string, CreditGrant>> = {
	free: {
		ai_tokens: 10_000,
		api_calls: 1_000,
		documents: 50,
	},
	pro: {
		ai_tokens: 500_000,
		api_calls: 50_000,
		documents: "unlimited",
	},
	enterprise: {
		ai_tokens: "unlimited",
		api_calls: "unlimited",
		documents: "unlimited",
	},
};

/** Tiers from lowest to highest. */
export const TIER_ORDER = ["free", "pro", "enterprise"] as const;

export type PlanTier = (typeof TIER_ORDER)[number];

export interface FeatureEntry {
	/** Minimum tier. "free" = all plans. */
	tier: PlanTier;
	/** Links to LIMITS[planId][limitKey] for the matrix. */
	limitKey?: keyof PlanLimits;
	hidden?: boolean;
}

/** Features by category; add or delete entries. Features equal on all plans are left out. */
export const FEATURE_CATALOG = {
	auth: {
		passkeys: { tier: "pro" },
		sso: { tier: "enterprise" },
	},
	orgs: {
		orgs: { tier: "free", limitKey: "organizations" },
		members: { tier: "free", limitKey: "membersPerOrg" },
		audit: { tier: "pro", limitKey: "auditLogDays" },
	},
	api: {
		keys: { tier: "free", limitKey: "apiKeys" },
		webhooks: { tier: "pro", limitKey: "webhooks" },
	},
	infrastructure: {
		storage: { tier: "free", limitKey: "storageMb" },
	},
	support: {
		community: { tier: "free" },
		email: { tier: "pro" },
		dedicated: { tier: "enterprise" },
		sla: { tier: "enterprise" },
	},
} as const satisfies Record<string, Record<string, FeatureEntry>>;

// Derived helpers (do not edit)

export const PLAN_IDS = Object.keys(PLANS) as PlanId[];

export type AudienceId = "saas" | "marketing";
export type BillingType = Plan["billingType"];
export type BillingInterval = NonNullable<Plan["interval"]>;
