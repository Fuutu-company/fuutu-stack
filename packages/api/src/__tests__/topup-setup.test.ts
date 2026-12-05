import { beforeEach, describe, expect, it, vi } from "vitest";

const warn = vi.hoisted(() => vi.fn());
vi.mock("@fuutu/logs", () => ({
	createLogger: () => ({ warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

const priced = vi.hoisted(() => ({ ids: new Set<string>() }));
vi.mock("@fuutu/payments/config.server", () => ({
	getCreditTopupPriceId: (id: string) =>
		priced.ids.has(id) ? `price_${id}` : undefined,
}));

async function load() {
	vi.resetModules();
	return import("../modules/payments/topup-setup");
}

beforeEach(() => {
	warn.mockClear();
	priced.ids = new Set();
});

describe("credit meters without a purchasable top-up", () => {
	it("lists meters whose packages have no price ID, or that have none", async () => {
		priced.ids = new Set(["ai_tokens_100k"]);
		const { getMetersWithoutTopup } = await load();
		expect(getMetersWithoutTopup()).toEqual(["api_calls", "documents"]);
	});

	it("warns the operator once per process, naming the meters", async () => {
		const { warnMetersWithoutTopupOnce } = await load();
		warnMetersWithoutTopupOnce();
		warnMetersWithoutTopupOnce();
		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn.mock.calls[0]?.[1]).toEqual({
			meters: ["ai_tokens", "api_calls", "documents"],
		});
		expect(warn.mock.calls[0]?.[0]).toContain("CREDIT_TOPUPS");
	});
});
