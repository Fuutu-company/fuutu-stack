import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@fuutu/db", () => ({
	grantRecurringCreditsTx: vi.fn(),
	grantTopUpCreditsTx: vi.fn(),
}));

vi.mock("@fuutu/logs", () => ({
	createLogger: () => ({
		info: vi.fn(),
		warn: vi.fn(),
		error: vi.fn(),
	}),
}));

import { grantRecurringCreditsTx, grantTopUpCreditsTx } from "@fuutu/db";
import {
	grantManualCredits,
	grantRecurringCredits,
	grantTopUpCredits,
} from "../grant";

beforeEach(() => {
	vi.clearAllMocks();
});

describe("grantRecurringCredits", () => {
	it("calls grantRecurringCreditsTx with parsed params", async () => {
		vi.mocked(grantRecurringCreditsTx).mockResolvedValue(undefined);
		const periodEnd = new Date("2026-12-31");

		await grantRecurringCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 500_000,
			periodEnd,
		});

		expect(grantRecurringCreditsTx).toHaveBeenCalledWith({
			userId: "user-1",
			organizationId: undefined,
			meterKey: "ai_tokens",
			amount: 500_000,
			periodEnd,
		});
	});

	it("works with organizationId", async () => {
		vi.mocked(grantRecurringCreditsTx).mockResolvedValue(undefined);
		const periodEnd = new Date("2026-12-31");

		await grantRecurringCredits({
			organizationId: "org-1",
			meterKey: "api_calls",
			amount: 50_000,
			periodEnd,
		});

		expect(grantRecurringCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({ organizationId: "org-1", userId: undefined }),
		);
	});

	it("rejects when both userId and organizationId are set (owner XOR)", async () => {
		await expect(
			grantRecurringCredits({
				userId: "user-1",
				organizationId: "org-1",
				meterKey: "ai_tokens",
				amount: 100,
				periodEnd: new Date(),
			}),
		).rejects.toThrow();
	});

	it("rejects when neither userId nor organizationId is set", async () => {
		await expect(
			grantRecurringCredits({
				meterKey: "ai_tokens",
				amount: 100,
				periodEnd: new Date(),
			}),
		).rejects.toThrow();
	});

	it("rejects non-positive amount", async () => {
		await expect(
			grantRecurringCredits({
				userId: "user-1",
				meterKey: "ai_tokens",
				amount: 0,
				periodEnd: new Date(),
			}),
		).rejects.toThrow();
	});

	it("rejects non-integer amount", async () => {
		await expect(
			grantRecurringCredits({
				userId: "user-1",
				meterKey: "ai_tokens",
				amount: 1.5,
				periodEnd: new Date(),
			}),
		).rejects.toThrow();
	});

	it("rejects missing periodEnd", async () => {
		await expect(
			grantRecurringCredits({
				userId: "user-1",
				meterKey: "ai_tokens",
				amount: 100,
				periodEnd: "2026-12-31" as unknown as Date,
			}),
		).rejects.toThrow();
	});

	it("throws on unknown meter key without calling the tx", async () => {
		await expect(
			grantRecurringCredits({
				userId: "user-1",
				meterKey: "unknown_meter",
				amount: 100,
				periodEnd: new Date(),
			}),
		).rejects.toThrow('unknown meter key "unknown_meter"');

		expect(grantRecurringCreditsTx).not.toHaveBeenCalled();
	});

	it("rejects amount above int4 max", async () => {
		await expect(
			grantRecurringCredits({
				userId: "user-1",
				meterKey: "ai_tokens",
				amount: 2_147_483_648,
				periodEnd: new Date(),
			}),
		).rejects.toThrow();
	});

	it("propagates tx errors", async () => {
		vi.mocked(grantRecurringCreditsTx).mockRejectedValue(new Error("db down"));

		await expect(
			grantRecurringCredits({
				userId: "user-1",
				meterKey: "ai_tokens",
				amount: 100,
				periodEnd: new Date(),
			}),
		).rejects.toThrow("db down");
	});
});

describe("grantTopUpCredits", () => {
	it("rejects when both userId and organizationId are set (owner XOR)", async () => {
		await expect(
			grantTopUpCredits({
				userId: "user-1",
				organizationId: "org-1",
				meterKey: "ai_tokens",
				amount: 10_000,
			}),
		).rejects.toThrow();
	});

	it("rejects when neither userId nor organizationId is set", async () => {
		await expect(
			grantTopUpCredits({ meterKey: "ai_tokens", amount: 10_000 }),
		).rejects.toThrow();
	});

	it("throws on unknown meter key without calling the tx", async () => {
		await expect(
			grantTopUpCredits({
				userId: "user-1",
				meterKey: "unknown_meter",
				amount: 10_000,
			}),
		).rejects.toThrow('unknown meter key "unknown_meter"');

		expect(grantTopUpCreditsTx).not.toHaveBeenCalled();
	});

	it("calls grantTopUpCreditsTx with parsed params and defaults", async () => {
		vi.mocked(grantTopUpCreditsTx).mockResolvedValue("pkg-1");

		await grantTopUpCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 10_000,
		});

		expect(grantTopUpCreditsTx).toHaveBeenCalledWith({
			userId: "user-1",
			organizationId: undefined,
			meterKey: "ai_tokens",
			amount: 10_000,
			expiresAt: undefined,
			purchaseId: undefined,
			priority: undefined,
		});
	});

	it("passes optional fields through", async () => {
		vi.mocked(grantTopUpCreditsTx).mockResolvedValue("pkg-1");
		const expiresAt = new Date(Date.now() + 30 * 24 * 3600 * 1000);

		await grantTopUpCredits({
			organizationId: "org-1",
			meterKey: "ai_tokens",
			amount: 10_000,
			expiresAt,
			purchaseId: "purchase-1",
			priority: 5,
		});

		expect(grantTopUpCreditsTx).toHaveBeenCalledWith({
			userId: undefined,
			organizationId: "org-1",
			meterKey: "ai_tokens",
			amount: 10_000,
			expiresAt,
			purchaseId: "purchase-1",
			priority: 5,
		});
	});

	it("rejects a past expiresAt", async () => {
		await expect(
			grantTopUpCredits({
				userId: "user-1",
				meterKey: "ai_tokens",
				amount: 10_000,
				expiresAt: new Date("2000-01-01"),
			}),
		).rejects.toThrow();
	});

	it("accepts null expiresAt and purchaseId", async () => {
		vi.mocked(grantTopUpCreditsTx).mockResolvedValue("pkg-1");

		await grantTopUpCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 10_000,
			expiresAt: null,
			purchaseId: null,
		});

		expect(grantTopUpCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({ expiresAt: null, purchaseId: null }),
		);
	});

	it("rejects an empty purchaseId", async () => {
		await expect(
			grantTopUpCredits({
				userId: "user-1",
				meterKey: "ai_tokens",
				amount: 10_000,
				purchaseId: "",
			}),
		).rejects.toThrow();

		expect(grantTopUpCreditsTx).not.toHaveBeenCalled();
	});

	it("rejects priority outside the int4 range", async () => {
		await expect(
			grantTopUpCredits({
				userId: "user-1",
				meterKey: "ai_tokens",
				amount: 10_000,
				priority: 2_147_483_648,
			}),
		).rejects.toThrow();
		await expect(
			grantTopUpCredits({
				userId: "user-1",
				meterKey: "ai_tokens",
				amount: 10_000,
				priority: -2_147_483_649,
			}),
		).rejects.toThrow();

		expect(grantTopUpCreditsTx).not.toHaveBeenCalled();
	});

	it("rejects non-positive amount", async () => {
		await expect(
			grantTopUpCredits({
				userId: "user-1",
				meterKey: "ai_tokens",
				amount: -5,
			}),
		).rejects.toThrow();
	});

	it("rejects non-integer amount", async () => {
		await expect(
			grantTopUpCredits({
				userId: "user-1",
				meterKey: "ai_tokens",
				amount: 2.5,
			}),
		).rejects.toThrow();
	});

	it("propagates tx errors", async () => {
		vi.mocked(grantTopUpCreditsTx).mockRejectedValue(new Error("db down"));

		await expect(
			grantTopUpCredits({
				userId: "user-1",
				meterKey: "ai_tokens",
				amount: 100,
			}),
		).rejects.toThrow("db down");
	});
});

describe("manual grants", () => {
	it("grantManualCredits creates a separate package with reason manual_grant", async () => {
		vi.mocked(grantTopUpCreditsTx).mockResolvedValue("pkg-1");
		await grantManualCredits({
			organizationId: "org-1",
			meterKey: "ai_tokens",
			amount: 5_000,
		});
		expect(grantTopUpCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({
				organizationId: "org-1",
				meterKey: "ai_tokens",
				amount: 5_000,
				reason: "manual_grant",
				// Revocable as a manual grant: always carries a category.
				category: "support",
			}),
		);
	});

	it("grantManualCredits returns the package and records who granted it, with the customer note", async () => {
		vi.mocked(grantTopUpCreditsTx).mockResolvedValue("pkg-9");
		const expiresAt = new Date("2099-01-01");
		const packageId = await grantManualCredits({
			userId: "u-1",
			meterKey: "ai_tokens",
			amount: 1_000,
			expiresAt,
			category: "refund",
			customerNote: "Sorry for the outage",
			grantedById: "admin-1",
		});
		expect(packageId).toBe("pkg-9");
		expect(grantTopUpCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({
				userId: "u-1",
				expiresAt,
				category: "refund",
				customerNote: "Sorry for the outage",
				metadata: { grantedById: "admin-1" },
			}),
		);
	});

	it("grantManualCredits rejects an unknown meter", async () => {
		await expect(
			grantManualCredits({ userId: "u-1", meterKey: "nope", amount: 1 }),
		).rejects.toThrow(/unknown meter/);
	});

	it("grantRecurringCredits passes a manual reason through", async () => {
		vi.mocked(grantRecurringCreditsTx).mockResolvedValue(undefined);
		const periodEnd = new Date("2099-01-01");
		await grantRecurringCredits({
			userId: "u-1",
			meterKey: "ai_tokens",
			amount: 50_000,
			periodEnd,
			reason: "manual_grant",
		});
		expect(grantRecurringCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({ reason: "manual_grant", amount: 50_000 }),
		);
	});
});
