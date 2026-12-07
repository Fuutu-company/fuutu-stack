// Meter catalog. Dependency-free: `@fuutu/payments/config` re-exports it and must stay client-safe.

/** What a meter measures. Separate meters per resource or one shared meter both work. Docs: payments/credits */
export interface CreditMeter {
	/** e.g. "ai_tokens" */
	key: string;
	label: string;
	unit: "count" | "tokens" | "mb" | "seconds";
	/** "month": on renewal or monthly; "never": top-up packages only. */
	resetOn: "month" | "year" | "never";
	/** Overage is tracked, not blocked, for callers passing `allowOverage: true`. */
	allowOverage?: boolean;
	/** How an organization's members share this meter. Default: one pool. */
	organization?: MeterOrganizationConfig;
}

export interface MeterOrganizationConfig {
	/** "pool" (default) or "perMember": each member gets a share of the recurring credits. */
	allocation?: "pool" | "perMember";
	/** "perMember" only: beyond the share, "block" (default) or spend the org's top-ups and overage ("shared"). */
	beyondIncluded?: "block" | "shared";
	/** Org admins may cap members. Default false. */
	memberCaps?: boolean;
}

export function meterOrganizationConfig(
	meter: Pick<CreditMeter, "organization">,
): Required<MeterOrganizationConfig> {
	return {
		allocation: meter.organization?.allocation ?? "pool",
		beyondIncluded: meter.organization?.beyondIncluded ?? "block",
		memberCaps: meter.organization?.memberCaps ?? false,
	};
}

/** Credit meters your app tracks; each gets its own balance. */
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

export function getMeter(meterKey: string): CreditMeter | undefined {
	return CREDIT_METERS.find((m) => m.key === meterKey);
}
