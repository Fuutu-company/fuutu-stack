import { describe, expect, it, vi } from "vitest";

vi.mock("@fuutu/db", () => ({
	PLAN_GRANT_SOURCE: "plan_grant",
	SUBSCRIPTION_GRANT_REASON: "subscription_grant",
	TOPUP_PURCHASE_REASON: "topup_purchase",
}));

import { creditEventKind, isCreditDebit } from "../events";

/**
 * What a credit history row is. Every `CreditEvent.amount` is stored
 * positive; the source says which way it went. Regression (QA B08): usage
 * showed as "+2921 · Monthly", exactly like a grant — the consume `source`
 * (`recurring`: taken from the monthly allowance) was read as the label.
 */
describe("creditEventKind", () => {
	it("a consume is usage, whichever pool it drew from", () => {
		for (const source of ["recurring", "topup", "overage", "unlimited"]) {
			expect(
				creditEventKind({
					source,
					reason: "chat.messages.send",
					packageId: null,
				}),
			).toBe("usage");
		}
	});

	it("the seeded demo usage (reason ai_chat_message) is usage", () => {
		expect(
			creditEventKind({
				source: "recurring",
				reason: "ai_chat_message",
				packageId: null,
			}),
		).toBe("usage");
	});

	it("a plan's recurring grant is the allowance — lazy or by subscription webhook", () => {
		expect(
			creditEventKind({
				source: "plan_grant",
				reason: "plan_grant",
				packageId: null,
			}),
		).toBe("allowance");
		expect(
			creditEventKind({
				source: "admin_grant",
				reason: "subscription_grant",
				packageId: null,
			}),
		).toBe("allowance");
	});

	it("a purchased package is a top-up", () => {
		expect(
			creditEventKind({
				source: "admin_grant",
				reason: "topup_purchase",
				packageId: "pkg-1",
			}),
		).toBe("topup");
	});

	it("credits support granted by hand are support credits", () => {
		expect(
			creditEventKind({
				source: "admin_grant",
				reason: "manual_grant",
				packageId: "pkg-2",
			}),
		).toBe("support");
	});

	it("expired, revoked and reset credits are a removal", () => {
		for (const reason of ["manual_revoke", "expired", "period_reset"]) {
			expect(
				creditEventKind({ source: "reset", reason, packageId: null }),
			).toBe("removal");
		}
	});
});

describe("isCreditDebit", () => {
	it("usage and removals take credits away; grants add them", () => {
		expect(isCreditDebit("usage")).toBe(true);
		expect(isCreditDebit("removal")).toBe(true);
		expect(isCreditDebit("allowance")).toBe(false);
		expect(isCreditDebit("topup")).toBe(false);
		expect(isCreditDebit("support")).toBe(false);
		expect(isCreditDebit("grant")).toBe(false);
	});
});
