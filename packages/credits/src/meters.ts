/**
 * Credit meter catalog — the leaf module shared by @fuutu/credits
 * (balance/consume logic) and @fuutu/payments (plan grants, pricing UI).
 *
 * Kept dependency-free on purpose: payments re-exports this from
 * `@fuutu/payments/config`, which must stay client-safe.
 */

/**
 * Credit meter definition — what is being measured.
 * App-defined: add whatever your app needs to track.
 *
 * Examples:
 *   - { key: "ai_tokens", label: "AI Tokens", unit: "tokens", resetOn: "month" }
 *   - { key: "images", label: "Image Generations", unit: "count", resetOn: "month" }
 *   - { key: "api_calls", label: "API Calls", unit: "count", resetOn: "month" }
 *
 * You can have separate meters per resource type (10 images + 20 videos)
 * OR a shared meter (40 "generations" usable for either).
 */
export interface CreditMeter {
	/** Unique key — e.g. "ai_tokens", "api_calls", "images" */
	key: string;
	/** Display name for UI — e.g. "AI Tokens", "Image Generations" */
	label: string;
	/** Unit of measurement */
	unit: "count" | "tokens" | "mb" | "seconds";
	/**
	 * When does the recurring balance reset?
	 * "month" = on subscription renewal or 1st of month
	 * "year"  = annually
	 * "never" = never expires (only relevant for top-up packages)
	 */
	resetOn: "month" | "year" | "never";
	/**
	 * Allow consumption beyond the granted amount?
	 * If true, overage is tracked but not blocked — for callers that pass
	 * `allowOverage: true` (the AI meter does so only for owners with an
	 * active paid plan). Useful for AI tokens with pay-as-you-go billing.
	 */
	allowOverage?: boolean;
	/**
	 * How an organization's members share this meter (org-owned credits
	 * only; personal accounts always have one pot). Default: one pool,
	 * no member caps — who spent what stays on `CreditEvent.actorUserId`.
	 */
	organization?: MeterOrganizationConfig;
}

export interface MeterOrganizationConfig {
	/**
	 * "pool" (default): every member spends the org's credits.
	 * "perMember": each member gets a share of the recurring credits —
	 * the plan's `{ perSeat }` amount, or the grant split across the seats.
	 */
	allocation?: "pool" | "perMember";
	/**
	 * "perMember" only — beyond the share a member is blocked ("block",
	 * default) or spends the org's top-ups and overage ("shared").
	 */
	beyondIncluded?: "block" | "shared";
	/**
	 * Org admins may set a cap per member. Default false (opt-in): only
	 * caps or a "perMember" allocation keep per-member usage rows.
	 */
	memberCaps?: boolean;
}

/** A meter's organization config with its defaults applied. */
export function meterOrganizationConfig(
	meter: Pick<CreditMeter, "organization">,
): Required<MeterOrganizationConfig> {
	return {
		allocation: meter.organization?.allocation ?? "pool",
		beyondIncluded: meter.organization?.beyondIncluded ?? "block",
		memberCaps: meter.organization?.memberCaps ?? false,
	};
}

/**
 * Credit meters — define what your app tracks.
 * Add/remove meters as needed. Each meter gets its own balance.
 */
export const CREDIT_METERS: CreditMeter[] = [
	{
		key: "ai_tokens",
		label: "AI Tokens",
		unit: "tokens",
		resetOn: "month",
		allowOverage: true,
	},
	{ key: "api_calls", label: "API Calls", unit: "count", resetOn: "month" },
	{ key: "documents", label: "Documents", unit: "count", resetOn: "month" },
];

/** Get a meter definition by key. */
export function getMeter(meterKey: string): CreditMeter | undefined {
	return CREDIT_METERS.find((m) => m.key === meterKey);
}
