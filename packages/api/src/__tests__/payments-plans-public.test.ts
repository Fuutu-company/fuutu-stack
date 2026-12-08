import { PLAN_IDS, PLANS, type Plan } from "@fuutu/payments/config";
import { makeSession } from "@fuutu/test-utils";
import { call } from "@orpc/server";
import { describe, expect, it } from "vitest";
import type { Context } from "../context";
import { plansRouter } from "../modules/payments/plans/router";

// External sites and agents read prices from this public route instead of copying them.

const context = makeSession<Context>(null);

async function listPlans(input?: { locale?: string }) {
	return call(plansRouter.list, input, { context });
}

describe("GET /payments/plans (public pricing source)", () => {
	it("returns localized name and description, never empty", async () => {
		const { items, locale } = await listPlans();

		expect(locale).toBe("en");
		expect(items.length).toBeGreaterThan(0);
		for (const item of items) {
			expect(item.name).not.toBe("");
			expect(item.description).not.toBe("");
		}
		expect(items.find((i) => i.id === "pro")?.name).toBe("Pro");
	});

	it("localizes copy for a requested locale", async () => {
		const { items, locale } = await listPlans({ locale: "de" });

		expect(locale).toBe("de");
		expect(items.find((i) => i.id === "pro")?.description).toBe(
			"Für Teams, die mehr Leistung und Skalierung brauchen.",
		);
	});

	it("falls back to the default locale for an unknown one", async () => {
		const { locale, items } = await listPlans({ locale: "xx" });

		expect(locale).toBe("en");
		expect(items.find((i) => i.id === "pro")?.name).toBe("Pro");
	});

	it("returns numeric amounts in minor units with an ISO 4217 currency", async () => {
		const { items } = await listPlans();

		for (const item of items) {
			const plan = PLANS[item.id as keyof typeof PLANS] as Plan;
			expect(item.currency).toBe(plan.currency.toUpperCase());
			expect(item.currency).toMatch(/^[A-Z]{3}$/);
			expect(item.billingType).toBe(plan.billingType);
			expect(item.amount).toBe(plan.amount < 0 ? null : plan.amount);
			expect(item.interval).toBe(plan.interval ?? null);
			expect(item.seatBased).toBe(plan.seatBased === true);
		}

		const pro = items.find((i) => i.id === "pro");
		expect(pro).toMatchObject({
			amount: 1900,
			yearlyAmount: 19000,
			interval: "month",
			trialDays: 14,
			seatBased: true,
		});
		expect(items.find((i) => i.id === "enterprise")?.amount).toBeNull();
	});

	it("keeps the existing fields", async () => {
		const { items } = await listPlans();
		const pro = items.find((i) => i.id === "pro");

		expect(pro).toMatchObject({
			id: "pro",
			price: "$19",
			yearlyPrice: "$190",
			highlighted: true,
		});
		expect(pro?.features.length).toBe(pro?.featureIds.length);
	});

	it("exposes no provider ids, env var names or limits", async () => {
		const body = JSON.stringify(await listPlans());

		for (const id of PLAN_IDS) {
			const plan = PLANS[id] as Plan;
			for (const envVar of Object.values(plan.priceIdEnvVars ?? {})) {
				expect(body).not.toContain(envVar);
			}
		}
		expect(body).not.toMatch(/productId|priceId|PRICE_ID|limits/i);
	});
});
