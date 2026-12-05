import type { Page } from "@playwright/test";
import { featureOff } from "./features";
import { expect, test } from "./fixtures";

/**
 * "Buy more credits" on a meter card opens a dialog with that meter's
 * top-up packages only; buying opens the checkout, which returns with
 * `?topup=success`. The package list and the checkout are stubbed: which
 * packages have a price ID depends on the environment, and a real
 * checkout would leave the app.
 */

// Wire shape of payments.topupPackages.list (oRPC RPC link).
const PACKAGES = [
	{
		id: "ai_tokens_100k",
		meterKey: "ai_tokens",
		amount: 100_000,
		displayPrice: "$10",
		popular: true,
	},
	{
		id: "ai_tokens_500k",
		meterKey: "ai_tokens",
		amount: 500_000,
		displayPrice: "$40",
	},
	{
		id: "api_calls_50k",
		meterKey: "api_calls",
		amount: 50_000,
		displayPrice: "$5",
	},
];

async function stubPackages(page: Page) {
	await page.route("**/api/rpc/payments/topupPackages/list", (route) =>
		route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ json: { packages: PACKAGES } }),
		}),
	);
}

/** Records the checkout input; the "provider" sends the buyer straight back. */
async function stubCheckout(page: Page): Promise<{ input: unknown }> {
	const seen: { input: unknown } = { input: undefined };
	await page.route("**/api/rpc/payments/topupCheckout/create", (route) => {
		const body = route.request().postDataJSON() as {
			json: { successUrl: string };
		};
		seen.input = body.json;
		return route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ json: { url: body.json.successUrl } }),
		});
	});
	return seen;
}

function meterCard(page: Page, meter: RegExp) {
	return page
		.locator("[data-slot='card']")
		.filter({ has: page.getByText(meter) })
		.filter({ has: page.getByRole("button", { name: "Buy more credits" }) });
}

test.describe("credits top-up dialog", () => {
	test.skip(...featureOff("credits"));

	test("shows only the clicked meter's packages", async ({ page }) => {
		await stubPackages(page);
		await page.goto("/settings?tab=credits");

		await meterCard(page, /^AI Tokens$/)
			.getByRole("button", { name: "Buy more credits" })
			.click();
		const dialog = page.getByRole("dialog");
		await expect(dialog.getByText("100K AI Tokens")).toBeVisible();
		await expect(dialog.getByText("500K AI Tokens")).toBeVisible();
		await expect(dialog.getByText("50K API Calls")).toHaveCount(0);
		await page.keyboard.press("Escape");

		await meterCard(page, /^API Calls$/)
			.getByRole("button", { name: "Buy more credits" })
			.click();
		await expect(dialog.getByText("50K API Calls")).toBeVisible();
		await expect(dialog.getByText(/AI Tokens$/)).toHaveCount(0);
	});

	test("the page no longer lists every package in its own section", async ({
		page,
	}) => {
		await stubPackages(page);
		await page.goto("/settings?tab=credits");
		await expect(
			page.getByRole("button", { name: "Buy more credits" }).first(),
		).toBeVisible();
		await expect(page.getByText("100K AI Tokens")).toHaveCount(0);
		await expect(
			page.getByRole("heading", { name: "Usage history" }),
		).toBeVisible();
	});

	test("buying returns to the page with a success toast", async ({ page }) => {
		await stubPackages(page);
		const checkout = await stubCheckout(page);
		await page.goto("/settings?tab=credits");

		await meterCard(page, /^AI Tokens$/)
			.getByRole("button", { name: "Buy more credits" })
			.click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: "Buy", exact: true })
			.first()
			.click();

		await expect(page.getByText(/thanks for your purchase/i)).toBeVisible({
			timeout: 15_000,
		});
		expect(checkout.input).toMatchObject({
			topupId: "ai_tokens_100k",
			successUrl: "/settings?tab=credits&topup=success",
			cancelUrl: "/settings?tab=credits",
		});
		// The flag is consumed — a reload must not toast again.
		await expect(page).toHaveURL(/\/settings\?tab=credits$/);
	});

	test("an org owner buys for the organization", async ({ page, request }) => {
		const org = (await (
			await request.get("/api/organizations/acme")
		).json()) as { id: string };
		await stubPackages(page);
		const checkout = await stubCheckout(page);
		await page.goto("/organizations/acme/settings/credits");

		await meterCard(page, /^AI Tokens$/)
			.getByRole("button", { name: "Buy more credits" })
			.click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: "Buy", exact: true })
			.first()
			.click();

		await expect(page.getByText(/thanks for your purchase/i)).toBeVisible({
			timeout: 15_000,
		});
		expect(checkout.input).toMatchObject({
			topupId: "ai_tokens_100k",
			organizationId: org.id,
			successUrl: "/organizations/acme/settings/credits?topup=success",
		});
	});

	test("a meter without a purchasable package shows no button and no setup hint", async ({
		page,
	}) => {
		// The stub has no package for "documents". End users get no button
		// and no developer hint — that is operator information (server log
		// and /admin/system), in every environment.
		await stubPackages(page);
		await page.goto("/settings?tab=credits");
		await expect(
			meterCard(page, /^AI Tokens$/).getByRole("button", {
				name: "Buy more credits",
			}),
		).toBeVisible();
		const documents = page
			.locator("[data-slot='card']")
			.filter({ has: page.getByText(/^Documents$/) });
		await expect(documents).toBeVisible();
		await expect(
			documents.getByRole("button", { name: "Buy more credits" }),
		).toHaveCount(0);
		await expect(page.getByText(/CREDIT_TOPUPS|price ID/)).toHaveCount(0);
		await expect(page.getByTestId("topup-not-configured")).toHaveCount(0);
	});

	test("the system admin sees meters without a top-up on /admin/system", async ({
		page,
	}) => {
		await page.goto("/admin/system");
		await expect(
			page.getByRole("heading", { name: "Credit top-ups" }),
		).toBeVisible({ timeout: 15_000 });
	});

	test("an org member keeps the button; the dialog says who can buy", async ({
		browser,
		baseURL,
	}) => {
		const context = await browser.newContext({
			baseURL,
			storageState: { cookies: [], origins: [] },
		});
		await context.addCookies([
			{ name: "fuutu.consent.v1", value: "granted", url: baseURL },
		]);
		const page = await context.newPage();
		try {
			await page.goto("/auth/sign-in");
			await page.getByLabel("Email").fill("member@fuutu.local");
			await page.getByLabel("Password").fill("DevPassword!2345");
			await page.getByRole("button", { name: "Sign in", exact: true }).click();
			await page.waitForURL(/\/dashboard|\/onboarding/, { timeout: 30_000 });

			await stubPackages(page);
			await page.goto("/organizations/acme/settings/credits");
			const button = meterCard(page, /^AI Tokens$/).getByRole("button", {
				name: "Buy more credits",
			});
			await expect(button).toBeVisible({ timeout: 15_000 });
			// No permanent permission text on the cards.
			await expect(page.getByTestId("topup-no-permission")).toHaveCount(0);

			await button.click();
			const dialog = page.getByRole("dialog");
			await expect(dialog.getByTestId("topup-no-permission")).toHaveText(
				/don't have permission to buy credits/,
			);
			await expect(dialog.getByTestId("topup-packages")).toHaveCount(0);
			await expect(
				dialog.getByRole("button", { name: "Buy", exact: true }),
			).toHaveCount(0);
		} finally {
			await context.close();
		}
	});
});
