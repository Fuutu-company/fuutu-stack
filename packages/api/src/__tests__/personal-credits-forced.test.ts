import { makeSession, makeUser } from "@fuutu/test-utils";
import { call } from "@orpc/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";

/**
 * Forced organizations mode bills orgs only (QA N4): no personal credits.
 * The AI spend gate (`assertAiCredits` — every chat path, image
 * generation included, and any app AI feature built on it) refuses a
 * personal owner, and a personal top-up (credits nobody could spend) is
 * not sold. FORBIDDEN, `data.reason: "organization_required"`, before any
 * balance lookup or provider call. Org owners and the "on" mode are
 * unchanged.
 */

const mocks = vi.hoisted(() => ({
	organizationsMode: "forced" as "off" | "on" | "forced",
	getCreditBalance: vi.fn(),
	resolvePaymentProvider: vi.fn(),
	getFullOrganization: vi.fn(),
}));

vi.mock("@fuutu/config", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@fuutu/config")>();
	return {
		...actual,
		config: {
			...actual.config,
			features: new Proxy(actual.config.features, {
				get: (target, prop, receiver) =>
					prop === "organizationsMode"
						? mocks.organizationsMode
						: Reflect.get(target, prop, receiver),
			}),
		},
	};
});
vi.mock("@fuutu/db", () => ({ getCreditBalance: mocks.getCreditBalance }));
vi.mock("@fuutu/payments", async (importOriginal) => ({
	...(await importOriginal<typeof import("@fuutu/payments")>()),
	resolvePaymentProvider: mocks.resolvePaymentProvider,
}));
vi.mock("@fuutu/payments/config.server", () => ({
	getCreditTopupPriceId: () => "price-topup",
}));
vi.mock("@fuutu/auth", () => ({
	auth: { api: { getFullOrganization: mocks.getFullOrganization } },
}));

const { assertAiCredits } = await import("../modules/ai/metering");
const { createTopupCheckout } = await import(
	"../modules/payments/procedures/create-topup-checkout"
);
const { CREDIT_TOPUPS } = await import("@fuutu/payments");
const { paymentsConfig } = await import("@fuutu/payments/config");

const ORGANIZATION_REQUIRED = {
	code: "FORBIDDEN",
	data: { reason: "organization_required" },
};
const ORG_ID = "12345678-1234-1234-8123-123456789abc";
const creditsEnabled = paymentsConfig.creditsEnabled;

beforeEach(() => {
	vi.clearAllMocks();
	mocks.organizationsMode = "forced";
	// No credit lookups needed to see whether the owner is accepted.
	paymentsConfig.creditsEnabled = false;
	mocks.resolvePaymentProvider.mockReturnValue({
		createCheckoutLink: vi.fn(async () => ({ url: "https://pay.test/c" })),
	});
	mocks.getFullOrganization.mockResolvedValue({
		id: ORG_ID,
		members: [{ id: "m-1", userId: "user-1", role: "owner" }],
	});
});
afterAll(() => {
	paymentsConfig.creditsEnabled = creditsEnabled;
});

describe("forced mode: assertAiCredits (the AI spend gate)", () => {
	it("refuses a personal owner before any balance lookup", async () => {
		await expect(
			assertAiCredits({ userId: "user-1" }, 10),
		).rejects.toMatchObject(ORGANIZATION_REQUIRED);
		paymentsConfig.creditsEnabled = true;
		await expect(
			assertAiCredits({ userId: "user-1" }, 10),
		).rejects.toMatchObject(ORGANIZATION_REQUIRED);
		expect(mocks.getCreditBalance).not.toHaveBeenCalled();
	});

	it("accepts an organization owner", async () => {
		await expect(
			assertAiCredits({ organizationId: ORG_ID }, 10),
		).resolves.toEqual({ allowOverage: false });
	});

	it('"on" mode keeps personal spending', async () => {
		mocks.organizationsMode = "on";
		await expect(assertAiCredits({ userId: "user-1" }, 10)).resolves.toEqual({
			allowOverage: false,
		});
	});
});

describe("forced mode: payments.createTopupCheckout", () => {
	const topupId = CREDIT_TOPUPS[0]?.id ?? "topup";
	const context = makeSession<Context>(makeUser({ id: "user-1" }));

	it("sells no personal top-up", async () => {
		await expect(
			call(createTopupCheckout, { topupId }, { context }),
		).rejects.toMatchObject(ORGANIZATION_REQUIRED);
		expect(mocks.resolvePaymentProvider).not.toHaveBeenCalled();
	});

	it("still sells an org top-up", async () => {
		await expect(
			call(
				createTopupCheckout,
				{ topupId, organizationId: ORG_ID },
				{ context },
			),
		).resolves.toEqual({ url: "https://pay.test/c" });
	});
});
