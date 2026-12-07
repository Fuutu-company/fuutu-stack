import {
	PLAN_GRANT_SOURCE,
	SUBSCRIPTION_GRANT_REASON,
	TOPUP_PURCHASE_REASON,
} from "@fuutu/db";
import { MANUAL_GRANT_REASON } from "./grant";

/**
 * `allowance`: a plan's recurring grant; `support`: granted by hand;
 * `removal`: expired, taken back or reset.
 */
export type CreditEventKind =
	| "usage"
	| "allowance"
	| "topup"
	| "support"
	| "grant"
	| "removal";

/** Consume sources: the pool it drew from. */
const CONSUME_SOURCES = new Set(["recurring", "topup", "overage", "unlimited"]);

/** `amount` is always positive; source and reason say which way it went. */
export function creditEventKind(event: {
	source: string;
	reason: string;
	packageId: string | null;
}): CreditEventKind {
	if (CONSUME_SOURCES.has(event.source)) return "usage";
	if (event.source === "reset") return "removal";
	if (event.source === PLAN_GRANT_SOURCE) return "allowance";
	if (event.reason === MANUAL_GRANT_REASON) return "support";
	if (event.reason === SUBSCRIPTION_GRANT_REASON) return "allowance";
	if (event.reason === TOPUP_PURCHASE_REASON || event.packageId) {
		return "topup";
	}
	return "grant";
}

/** Shown negative. */
export function isCreditDebit(kind: CreditEventKind): boolean {
	return kind === "usage" || kind === "removal";
}
