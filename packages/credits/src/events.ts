import {
	PLAN_GRANT_SOURCE,
	SUBSCRIPTION_GRANT_REASON,
	TOPUP_PURCHASE_REASON,
} from "@fuutu/db";
import { MANUAL_GRANT_REASON } from "./grant";

/**
 * What a credit history row is:
 * - `usage` — a consume (whichever pool it drew from);
 * - `allowance` — a plan's recurring grant (lazy plan grant, subscription);
 * - `topup` — a purchased credit package;
 * - `support` — credits support granted by hand (`manualBilling`);
 * - `grant` — any other grant;
 * - `removal` — credits that expired, were taken back or reset.
 */
export type CreditEventKind =
	| "usage"
	| "allowance"
	| "topup"
	| "support"
	| "grant"
	| "removal";

/** `CreditEvent.source` of a consume (`consumeCredits`): the pool it drew from. */
const CONSUME_SOURCES = new Set(["recurring", "topup", "overage", "unlimited"]);

/**
 * Classify a stored credit event. `CreditEvent.amount` is always positive —
 * the source and reason say which way it went (a consume's `source` names
 * the pool it drew from, e.g. `recurring`, never a grant).
 */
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

/** Whether an event of this kind took credits away (shown negative). */
export function isCreditDebit(kind: CreditEventKind): boolean {
	return kind === "usage" || kind === "removal";
}
