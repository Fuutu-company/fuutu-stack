import type { BrowserContext, Page } from "@playwright/test";
import { featureOff } from "./features";
import { expect, test } from "./fixtures";

/**
 * Every number on the credits pages is formatted for the locale, as on
 * the dashboard. Regression (QA N3): "Gesamt: 454551 verbleibend" and
 * "45449 von 500000" — the counts went into the messages unformatted.
 * The reads are stubbed with large values: the seeded balances depend on
 * the plan and on what earlier specs used.
 */

// Wire shape of credits.balance (oRPC RPC link).
const BALANCE = {
	meterKey: "ai_tokens",
	label: "AI Tokens",
	unit: "tokens",
	recurring: {
		granted: 500_000,
		consumed: 45_449,
		remaining: 454_551,
		periodEnd: null,
	},
	topups: {
		total: 40_000,
		consumed: 3_000,
		remaining: 37_000,
		packageCount: 2,
	},
	manual: { total: 25_000, consumed: 0, remaining: 25_000, packageCount: 1 },
	total: 491_551,
	unlimited: false,
};

const EVENTS = [
	{
		id: "evt-usage",
		meterKey: "ai_tokens",
		kind: "usage",
		amount: 45_449,
		signedAmount: -45_449,
		source: "recurring",
		reason: "ai_chat",
		createdAt: "2026-12-01T10:00:00.000Z",
		manualGrant: null,
	},
	{
		id: "evt-grant",
		meterKey: "ai_tokens",
		kind: "allowance",
		amount: 500_000,
		signedAmount: 500_000,
		source: "recurring",
		reason: "plan_grant",
		createdAt: "2026-12-01T09:00:00.000Z",
		manualGrant: null,
	},
];

const MEMBERS = {
	meterKey: "ai_tokens",
	allocation: "pool",
	beyondIncluded: "block",
	memberCaps: true,
	unlimited: false,
	periodEnd: null,
	pool: { granted: 500_000 },
	canManage: false,
	members: [
		{
			userId: "user-capped",
			role: "member",
			email: "capped@acme.test",
			consumed: 1_234,
			included: null,
			cap: 5_000,
			editable: false,
		},
		{
			userId: "user-open",
			role: "member",
			email: "open@acme.test",
			consumed: 2_345,
			included: null,
			cap: null,
			editable: false,
		},
	],
};

const json = (body: unknown) => ({
	status: 200,
	contentType: "application/json",
	body: JSON.stringify({ json: body }),
});

async function stubCredits(page: Page) {
	await page.route("**/api/rpc/credits/balance", (route) =>
		route.fulfill(json({ balances: [BALANCE] })),
	);
	await page.route("**/api/rpc/credits/history", (route) =>
		route.fulfill(json({ events: EVENTS })),
	);
	await page.route("**/api/rpc/credits/members", (route) =>
		route.fulfill(json(MEMBERS)),
	);
}

async function useGerman(context: BrowserContext, baseURL: string | undefined) {
	await context.addCookies([
		{ name: "NEXT_LOCALE", value: "de", url: baseURL },
	]);
}

test.describe("credits numbers follow the locale", () => {
	test.skip(...featureOff("credits"));

	test("organization credits (de)", async ({ page, context, baseURL }) => {
		await useGerman(context, baseURL);
		await stubCredits(page);
		await page.goto("/organizations/acme/settings/credits");

		await expect(page.getByText("Gesamt: 491.551 verbleibend")).toBeVisible({
			timeout: 15_000,
		});
		await expect(page.getByText("491.551 tokens")).toBeVisible();
		await expect(page.getByText("45.449 von 500.000")).toBeVisible();
		await expect(page.getByText("12.000 tokens")).toBeVisible();
		await expect(page.getByText("25.000 tokens")).toBeVisible();
		await expect(page.getByTestId("credit-event-amount")).toHaveText([
			"−45.449",
			"+500.000",
		]);
		await expect(page.getByText("1.234 von 5.000")).toBeVisible();
		await expect(page.getByText("Limit 5.000")).toBeVisible();
		await expect(page.getByText("2.345 verbraucht")).toBeVisible();
	});

	test("personal credits (de)", async ({ page, context, baseURL }) => {
		await useGerman(context, baseURL);
		await stubCredits(page);
		await page.goto("/settings?tab=credits");

		await expect(page.getByText("Gesamt: 491.551 verbleibend")).toBeVisible({
			timeout: 15_000,
		});
		await expect(page.getByText("491.551 tokens")).toBeVisible();
		await expect(page.getByText("45.449 von 500.000")).toBeVisible();
		await expect(page.getByText("12.000 tokens")).toBeVisible();
		await expect(page.getByText("25.000 tokens")).toBeVisible();
		await expect(page.getByTestId("credit-event-amount")).toHaveText([
			"−45.449",
			"+500.000",
		]);
	});

	test("organization credits (en)", async ({ page }) => {
		await stubCredits(page);
		await page.goto("/organizations/acme/settings/credits");

		await expect(page.getByText("Total: 491,551 remaining")).toBeVisible({
			timeout: 15_000,
		});
		await expect(page.getByText("45,449 of 500,000")).toBeVisible();
	});
});
