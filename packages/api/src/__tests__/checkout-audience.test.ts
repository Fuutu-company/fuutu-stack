import type { PlanId } from "@fuutu/payments/config";
import { fixturePlanId, makeSession, makeUser } from "@fuutu/test-utils";
import { call } from "@orpc/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";

// Per-test `Plan.audience` of the fixture pro plan.
const proAudience = vi.hoisted(() => ({
	current: undefined as { purchase?: string[]; assign?: string[] } | undefined,
}));

vi.mock("@fuutu/payments/config", async (importOriginal) => {
	const actual = {
		...(await importOriginal<typeof import("@fuutu/payments/config")>()),
		...(await import("@fuutu/test-utils")).planCatalogFixture,
	};
	return {
		...actual,
		PLANS: {
			...actual.PLANS,
			pro: new Proxy(actual.PLANS.pro, {
				get(target, prop, receiver) {
					if (prop === "audience") return proAudience.current;
					return Reflect.get(target, prop, receiver);
				},
			}),
		},
	};
});

vi.mock("@fuutu/payments/config.server", () => ({
	getPlanPriceId: vi.fn(() => "price-pro-monthly"),
	getPlanNoTrialPriceId: vi.fn(() => undefined),
}));

const mockProvider = vi.hoisted(() => ({
	id: "creem",
	trialsOnProduct: true as boolean | undefined,
	createCheckoutLink: vi.fn(),
}));

vi.mock("@fuutu/payments", () => ({
	assertCheckoutAllowed: vi.fn(async () => ({ trial: true })),
	CheckoutRejectedError: class CheckoutRejectedError extends Error {},
	resolvePaymentProvider: () => mockProvider,
	PaymentsDisabledError: class PaymentsDisabledError extends Error {},
	WebhookConfigError: class WebhookConfigError extends Error {},
	isProviderRequestError: () => false,
}));

vi.mock("@fuutu/db", () => ({
	countOrganizationMembers: vi.fn(async () => 1),
	getOrganizationWithMembers: vi.fn(async (id: string) => ({
		id,
		slug: "acme",
		members: [{ userId: "user-a", role: "owner" }],
	})),
}));
vi.mock("@fuutu/ai", () => ({ resolveAIProvider: vi.fn() }));
vi.mock("@fuutu/auth", () => ({
	auth: {
		api: {
			getFullOrganization: vi.fn(async () => ({
				id: "org-a",
				slug: "acme",
				members: [{ userId: "user-a", role: "owner" }],
			})),
		},
	},
}));

const { paymentsConfig } = await import("@fuutu/payments/config");
const { paymentsRouter } = await import("../modules/payments/router");

const context = makeSession<Context>(makeUser({ id: "user-a" }));
const pro = fixturePlanId<PlanId>("pro");
const original = paymentsConfig.billingAttachedTo;

describe("payments.checkout.create — plan audience", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		proAudience.current = undefined;
		mockProvider.createCheckoutLink.mockResolvedValue({
			url: "https://checkout.example.com",
		});
	});
	afterEach(() => {
		paymentsConfig.billingAttachedTo = original;
	});

	it("organization billing rejects a personal checkout of a paid plan", async () => {
		paymentsConfig.billingAttachedTo = "organization";
		await expect(
			call(paymentsRouter.checkout.create, { planId: pro }, { context }),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(mockProvider.createCheckoutLink).not.toHaveBeenCalled();
	});

	it("user billing rejects an organization checkout of a paid plan", async () => {
		paymentsConfig.billingAttachedTo = "user";
		await expect(
			call(
				paymentsRouter.checkout.create,
				{ planId: pro, organizationId: "org-a" },
				{ context },
			),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(mockProvider.createCheckoutLink).not.toHaveBeenCalled();
	});

	it("user billing accepts a personal checkout", async () => {
		paymentsConfig.billingAttachedTo = "user";
		await call(paymentsRouter.checkout.create, { planId: pro }, { context });
		expect(mockProvider.createCheckoutLink).toHaveBeenCalledOnce();
	});

	it("an assign-only plan (audience.purchase: []) is rejected for every owner kind", async () => {
		paymentsConfig.billingAttachedTo = "user";
		proAudience.current = { purchase: [] };
		await expect(
			call(paymentsRouter.checkout.create, { planId: pro }, { context }),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(mockProvider.createCheckoutLink).not.toHaveBeenCalled();
	});

	it("a plan opened to users is sold personally under organization billing", async () => {
		paymentsConfig.billingAttachedTo = "organization";
		proAudience.current = { purchase: ["user"] };
		await call(paymentsRouter.checkout.create, { planId: pro }, { context });
		expect(mockProvider.createCheckoutLink).toHaveBeenCalledOnce();
	});
});
