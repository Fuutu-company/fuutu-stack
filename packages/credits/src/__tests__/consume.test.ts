import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@fuutu/db", () => ({
	consumeCreditsTx: vi.fn(),
	getCreditBalance: vi.fn(),
	getActiveCreditPackages: vi.fn(),
}));

const mockLogInfo = vi.hoisted(() => vi.fn());
const mockLogDebug = vi.hoisted(() => vi.fn());
vi.mock("@fuutu/logs", () => ({
	createLogger: () => ({
		info: mockLogInfo,
		warn: vi.fn(),
		error: vi.fn(),
		debug: mockLogDebug,
	}),
}));

import {
	consumeCreditsTx,
	getActiveCreditPackages,
	getCreditBalance,
} from "@fuutu/db";
import { checkCredits, consumeCredits } from "../consume";
import { meterOrganizationConfig } from "../meters";

beforeEach(() => {
	vi.clearAllMocks();
});

describe("consumeCredits", () => {
	it("throws when neither userId nor organizationId is set", async () => {
		await expect(
			consumeCredits({ meterKey: "ai_tokens", amount: 10, reason: "test" }),
		).rejects.toThrow("either userId or organizationId must be set");
	});

	it("throws when both userId and organizationId are set (owner XOR)", async () => {
		await expect(
			consumeCredits({
				userId: "user-1",
				organizationId: "org-1",
				meterKey: "ai_tokens",
				amount: 10,
				reason: "test",
			}),
		).rejects.toThrow();
	});

	it("throws on unknown meter key", async () => {
		await expect(
			consumeCredits({
				userId: "user-1",
				meterKey: "unknown_meter",
				amount: 10,
				reason: "test",
			}),
		).rejects.toThrow('unknown meter key "unknown_meter"');
	});

	it("passes allowOverage=false from meter without allowOverage", async () => {
		vi.mocked(consumeCreditsTx).mockResolvedValue({
			ok: true,
			consumed: 10,
			remaining: 90,
			source: "recurring",
		});

		await consumeCredits({
			userId: "user-1",
			meterKey: "api_calls",
			amount: 10,
			reason: "test",
		});

		expect(consumeCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({ allowOverage: false }),
		);
	});

	it("passes allowOverage=true when the meter and the caller allow overage", async () => {
		vi.mocked(consumeCreditsTx).mockResolvedValue({
			ok: true,
			consumed: 10,
			remaining: 90,
			source: "recurring",
		});

		await consumeCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 10,
			reason: "test",
			allowOverage: true,
		});

		expect(consumeCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({ allowOverage: true }),
		);
	});

	it("passes allowOverage=false on an overage meter unless the caller allows it", async () => {
		vi.mocked(consumeCreditsTx).mockResolvedValue({
			ok: true,
			consumed: 10,
			remaining: 90,
			source: "recurring",
		});

		await consumeCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 10,
			reason: "test",
		});

		expect(consumeCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({ allowOverage: false }),
		);
	});

	it("passes allowOverage=false when the caller allows overage but the meter does not", async () => {
		vi.mocked(consumeCreditsTx).mockResolvedValue({
			ok: true,
			consumed: 10,
			remaining: 90,
			source: "recurring",
		});

		await consumeCredits({
			userId: "user-1",
			meterKey: "api_calls",
			amount: 10,
			reason: "test",
			allowOverage: true,
		});

		expect(consumeCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({ allowOverage: false }),
		);
	});

	it("returns ok result unchanged", async () => {
		const okResult = {
			ok: true,
			consumed: 10,
			remaining: 90,
			source: "recurring" as const,
		};
		vi.mocked(consumeCreditsTx).mockResolvedValue(okResult);

		const result = await consumeCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 10,
			reason: "test",
		});

		expect(result).toEqual(okResult);
	});

	it("returns credits_exceeded result unchanged", async () => {
		const exceededResult = {
			ok: false,
			consumed: 0,
			remaining: 0,
			source: "recurring" as const,
			error: "credits_exceeded" as const,
		};
		vi.mocked(consumeCreditsTx).mockResolvedValue(exceededResult);

		const result = await consumeCredits({
			userId: "user-1",
			meterKey: "api_calls",
			amount: 1000,
			reason: "test",
		});

		expect(result).toEqual(exceededResult);
	});

	it("passes deduplicated through from the tx result", async () => {
		vi.mocked(consumeCreditsTx).mockResolvedValue({
			ok: true,
			consumed: 10,
			remaining: 90,
			source: "recurring",
			deduplicated: true,
		});

		const result = await consumeCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 10,
			reason: "test",
			idempotencyKey: "idem-1",
		});

		expect(result.deduplicated).toBe(true);
	});

	it("logs a deduplicated replay at debug instead of the consumed message", async () => {
		vi.mocked(consumeCreditsTx).mockResolvedValue({
			ok: true,
			consumed: 10,
			remaining: 90,
			source: "recurring",
			deduplicated: true,
		});

		await consumeCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 10,
			reason: "test",
			idempotencyKey: "idem-1",
		});

		expect(mockLogDebug).toHaveBeenCalledWith(
			"deduplicated credit consume replay",
			expect.objectContaining({ meterKey: "ai_tokens" }),
		);
		expect(mockLogInfo).not.toHaveBeenCalledWith(
			"consumed credits",
			expect.anything(),
		);
	});

	it("propagates tx errors", async () => {
		vi.mocked(consumeCreditsTx).mockRejectedValue(new Error("db down"));

		await expect(
			consumeCredits({
				userId: "user-1",
				meterKey: "ai_tokens",
				amount: 10,
				reason: "test",
			}),
		).rejects.toThrow("db down");
	});

	it("passes idempotencyKey through to tx", async () => {
		vi.mocked(consumeCreditsTx).mockResolvedValue({
			ok: true,
			consumed: 10,
			remaining: 90,
			source: "recurring",
		});

		await consumeCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 10,
			reason: "test",
			idempotencyKey: "idem-1",
		});

		expect(consumeCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({ idempotencyKey: "idem-1" }),
		);
	});

	it("passes the acting user through to tx as actorUserId", async () => {
		vi.mocked(consumeCreditsTx).mockResolvedValue({
			ok: true,
			consumed: 10,
			remaining: 90,
			source: "recurring",
		});

		await consumeCredits({
			organizationId: "org-1",
			meterKey: "ai_tokens",
			amount: 10,
			reason: "test",
			actorUserId: "user-7",
		});

		expect(consumeCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({
				organizationId: "org-1",
				actorUserId: "user-7",
			}),
		);
	});

	// Review D2: member caps are opt-in. A plain pool meter writes no
	// per-member usage row; who spent it stays on CreditEvent.actorUserId.
	it("a pool meter without caps attributes the spend but keeps no member usage", async () => {
		vi.mocked(consumeCreditsTx).mockResolvedValue({
			ok: true,
			consumed: 10,
			remaining: 90,
			source: "recurring",
		});
		expect(meterOrganizationConfig({}).memberCaps).toBe(false);
		await consumeCredits({
			organizationId: "org-1",
			meterKey: "ai_tokens",
			amount: 10,
			reason: "test",
			actorUserId: "user-7",
		});
		const params = vi.mocked(consumeCreditsTx).mock.calls[0]?.[0];
		expect(params).toMatchObject({ actorUserId: "user-7" });
		expect(params?.member).toBeUndefined();
	});

	it("omits actorUserId when the caller does not pass one", async () => {
		vi.mocked(consumeCreditsTx).mockResolvedValue({
			ok: true,
			consumed: 10,
			remaining: 90,
			source: "recurring",
		});

		await consumeCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 10,
			reason: "test",
		});

		expect(vi.mocked(consumeCreditsTx).mock.calls[0]?.[0]).not.toHaveProperty(
			"actorUserId",
		);
	});

	it("rejects amount above int4 max", async () => {
		await expect(
			consumeCredits({
				userId: "user-1",
				meterKey: "ai_tokens",
				amount: 2_147_483_648,
				reason: "test",
			}),
		).rejects.toThrow();
	});

	it("rejects non-positive amount via schema", async () => {
		await expect(
			consumeCredits({
				userId: "user-1",
				meterKey: "ai_tokens",
				amount: 0,
				reason: "test",
			}),
		).rejects.toThrow();
	});

	it("rejects non-integer amount via schema", async () => {
		await expect(
			consumeCredits({
				userId: "user-1",
				meterKey: "ai_tokens",
				amount: 1.5,
				reason: "test",
			}),
		).rejects.toThrow();
	});

	it("passes metadata through to tx", async () => {
		vi.mocked(consumeCreditsTx).mockResolvedValue({
			ok: true,
			consumed: 10,
			remaining: 90,
			source: "recurring",
		});

		await consumeCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 10,
			reason: "test",
			metadata: { requestId: "req-1" },
		});

		expect(consumeCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({ metadata: { requestId: "req-1" } }),
		);
	});

	it("works with organizationId instead of userId", async () => {
		vi.mocked(consumeCreditsTx).mockResolvedValue({
			ok: true,
			consumed: 10,
			remaining: 90,
			source: "recurring",
		});

		await consumeCredits({
			organizationId: "org-1",
			meterKey: "ai_tokens",
			amount: 10,
			reason: "test",
		});

		expect(consumeCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({ organizationId: "org-1", userId: undefined }),
		);
	});
});

describe("checkCredits", () => {
	it("throws when neither userId nor organizationId is set", async () => {
		await expect(
			checkCredits({ meterKey: "ai_tokens", amount: 10 }),
		).rejects.toThrow("either userId or organizationId must be set");
	});

	it("throws when both userId and organizationId are set (owner XOR)", async () => {
		await expect(
			checkCredits({
				userId: "user-1",
				organizationId: "org-1",
				meterKey: "ai_tokens",
				amount: 10,
			}),
		).rejects.toThrow("only one of userId or organizationId may be set");
	});

	it("rejects a non-positive amount via schema", async () => {
		await expect(
			checkCredits({ userId: "user-1", meterKey: "ai_tokens", amount: 0 }),
		).rejects.toThrow();
		await expect(
			checkCredits({ userId: "user-1", meterKey: "ai_tokens", amount: -5 }),
		).rejects.toThrow();
	});

	it("rejects a non-integer amount via schema", async () => {
		await expect(
			checkCredits({ userId: "user-1", meterKey: "ai_tokens", amount: 1.5 }),
		).rejects.toThrow();
	});

	it("throws on unknown meter key", async () => {
		await expect(
			checkCredits({ userId: "user-1", meterKey: "unknown", amount: 10 }),
		).rejects.toThrow('unknown meter key "unknown"');
	});

	it("allows when recurring credits cover the amount", async () => {
		vi.mocked(getCreditBalance).mockResolvedValue({
			recurringGranted: 100,
			recurringConsumed: 10,
		} as never);
		vi.mocked(getActiveCreditPackages).mockResolvedValue([]);

		const result = await checkCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 50,
		});

		expect(result).toEqual({
			allowed: true,
			remaining: 40,
			wouldUseTopup: false,
		});
	});

	it("allows when recurring + topup cover the amount and sets wouldUseTopup", async () => {
		vi.mocked(getCreditBalance).mockResolvedValue({
			recurringGranted: 100,
			recurringConsumed: 90,
		} as never);
		vi.mocked(getActiveCreditPackages).mockResolvedValue([
			{ amount: 200, consumed: 0 } as never,
		]);

		const result = await checkCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 50,
		});

		expect(result).toEqual({
			allowed: true,
			remaining: 160,
			wouldUseTopup: true,
		});
	});

	it("denies when insufficient credits and no overage allowed", async () => {
		vi.mocked(getCreditBalance).mockResolvedValue({
			recurringGranted: 100,
			recurringConsumed: 100,
		} as never);
		vi.mocked(getActiveCreditPackages).mockResolvedValue([]);

		const result = await checkCredits({
			userId: "user-1",
			meterKey: "api_calls",
			amount: 10,
		});

		expect(result).toEqual({
			allowed: false,
			remaining: 0,
			wouldUseTopup: false,
		});
	});

	it("denies on an overage meter when the caller does not allow overage", async () => {
		vi.mocked(getCreditBalance).mockResolvedValue({
			recurringGranted: 100,
			recurringConsumed: 100,
		} as never);
		vi.mocked(getActiveCreditPackages).mockResolvedValue([]);

		const result = await checkCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 10,
		});

		expect(result).toEqual({
			allowed: false,
			remaining: 0,
			wouldUseTopup: false,
		});
	});

	it("allows via overage when the meter and the caller allow it", async () => {
		vi.mocked(getCreditBalance).mockResolvedValue({
			recurringGranted: 100,
			recurringConsumed: 100,
		} as never);
		vi.mocked(getActiveCreditPackages).mockResolvedValue([]);

		const result = await checkCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 10,
			allowOverage: true,
		});

		expect(result).toEqual({
			allowed: true,
			remaining: -10,
			wouldUseTopup: true,
		});
	});

	it("treats null balance as zero credits", async () => {
		vi.mocked(getCreditBalance).mockResolvedValue(null);
		vi.mocked(getActiveCreditPackages).mockResolvedValue([]);

		const result = await checkCredits({
			userId: "user-1",
			meterKey: "api_calls",
			amount: 10,
		});

		expect(result).toEqual({
			allowed: false,
			remaining: 0,
			wouldUseTopup: false,
		});
	});

	it("treats null balance as zero but allows overage the caller allows", async () => {
		vi.mocked(getCreditBalance).mockResolvedValue(null);
		vi.mocked(getActiveCreditPackages).mockResolvedValue([]);

		const result = await checkCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 10,
			allowOverage: true,
		});

		expect(result).toEqual({
			allowed: true,
			remaining: -10,
			wouldUseTopup: true,
		});
	});

	it("clamps recurring remaining at zero when consumed exceeds granted", async () => {
		vi.mocked(getCreditBalance).mockResolvedValue({
			recurringGranted: 50,
			recurringConsumed: 80,
		} as never);
		vi.mocked(getActiveCreditPackages).mockResolvedValue([
			{ amount: 100, consumed: 0 } as never,
		]);

		const result = await checkCredits({
			userId: "user-1",
			meterKey: "api_calls",
			amount: 40,
		});

		expect(result).toEqual({
			allowed: true,
			remaining: 60,
			wouldUseTopup: true,
		});
	});
});

describe("plan credit periods and unlimited meters", () => {
	it("checkCredits does not count the rest of an ended recurring period", async () => {
		vi.mocked(getCreditBalance).mockResolvedValue({
			recurringGranted: 10_000,
			recurringConsumed: 1_000,
			recurringPeriodEnd: new Date(Date.now() - 1000),
		} as never);
		vi.mocked(getActiveCreditPackages).mockResolvedValue([]);
		const result = await checkCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 10,
		});
		expect(result).toEqual({
			allowed: false,
			remaining: 0,
			wouldUseTopup: false,
		});
	});

	it("checkCredits counts a live recurring period", async () => {
		vi.mocked(getCreditBalance).mockResolvedValue({
			recurringGranted: 10_000,
			recurringConsumed: 1_000,
			recurringPeriodEnd: new Date(Date.now() + 86_400_000),
		} as never);
		vi.mocked(getActiveCreditPackages).mockResolvedValue([]);
		const result = await checkCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 10,
		});
		expect(result.allowed).toBe(true);
		expect(result.remaining).toBe(8_990);
	});

	it("consumeCredits passes the unlimited decision to the transaction", async () => {
		vi.mocked(consumeCreditsTx).mockResolvedValue({
			ok: true,
			consumed: 50,
			remaining: 0,
			source: "unlimited",
		});
		const result = await consumeCredits({
			organizationId: "org-1",
			meterKey: "documents",
			amount: 50,
			reason: "test",
			unlimited: true,
		});
		expect(result.source).toBe("unlimited");
		expect(consumeCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({ unlimited: true, allowOverage: false }),
		);
	});

	it("consumeCredits defaults unlimited to false", async () => {
		vi.mocked(consumeCreditsTx).mockResolvedValue({
			ok: true,
			consumed: 5,
			remaining: 5,
			source: "recurring",
		});
		await consumeCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 5,
			reason: "test",
		});
		expect(consumeCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({ unlimited: false }),
		);
	});
});

describe("no grace", () => {
	it("checkCredits blocks a recurring period that ended a second ago", async () => {
		vi.mocked(getCreditBalance).mockResolvedValue({
			recurringGranted: 10_000,
			recurringConsumed: 0,
			recurringPeriodEnd: new Date(Date.now() - 1000),
		} as never);
		vi.mocked(getActiveCreditPackages).mockResolvedValue([]);
		expect(
			await checkCredits({
				userId: "user-1",
				meterKey: "ai_tokens",
				amount: 10,
			}),
		).toEqual({ allowed: false, remaining: 0, wouldUseTopup: false });
	});

	it("consumeCredits sends no grace to the transaction", async () => {
		vi.mocked(consumeCreditsTx).mockResolvedValue({
			ok: true,
			consumed: 5,
			remaining: 5,
			source: "recurring",
		});
		await consumeCredits({
			userId: "user-1",
			meterKey: "ai_tokens",
			amount: 5,
			reason: "test",
		});
		expect(
			vi.mocked(consumeCreditsTx).mock.calls.at(-1)?.[0],
		).not.toHaveProperty("recurringGraceMs");
	});
});
