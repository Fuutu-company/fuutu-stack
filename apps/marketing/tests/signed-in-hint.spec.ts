import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { BrowserContext } from "@playwright/test";
import { expect, test } from "./fixtures";

/**
 * Signed-in hint: the app sets `<prefix>.signed_in=1` next to its session
 * cookie (`authConfig.signedInHint`, covered by apps/saas
 * tests/signed-in-hint.spec.ts); the marketing site then offers "Go to
 * dashboard" instead of "Sign in" / "Start free". Here the cookie is set the
 * way the app sets it — host-only on the shared host.
 */

/** The prefix the E2E server runs with: the port slot's locally, the default in CI. */
function authCookiePrefix(): string {
	const file = resolve(__dirname, "../../../.fuutu/project.json");
	if (process.env.CI || !existsSync(file)) return "better-auth";
	return JSON.parse(readFileSync(file, "utf8")).authCookiePrefix;
}

async function setHint(
	context: BrowserContext,
	baseURL: string | undefined,
	prefix: string,
) {
	await context.addCookies([
		{
			name: `${prefix}.signed_in`,
			value: "1",
			url: baseURL ?? "",
			sameSite: "Lax",
		},
	]);
}

test.describe("signed-in hint", () => {
	test("signed-out visitors see sign in and start free", async ({ page }) => {
		await page.goto("/");
		const header = page.locator("header");
		await expect(
			header.getByRole("link", { name: "Start free" }),
		).toBeVisible();
		await expect(
			header.getByRole("link", { name: "Go to dashboard" }),
		).toHaveCount(0);
	});

	test("signed-in visitors get a dashboard link instead", async ({
		page,
		context,
		baseURL,
		isMobile,
	}) => {
		await setHint(context, baseURL, authCookiePrefix());
		await page.goto("/");

		const header = page.locator("header");
		if (isMobile) {
			await header.getByRole("button", { name: "Toggle menu" }).click();
		}
		const dashboard = header
			.getByRole("link", { name: "Go to dashboard" })
			.filter({ visible: true })
			.first();
		await expect(dashboard).toBeVisible();
		await expect(dashboard).toHaveAttribute("href", /\/dashboard$/);
		await expect(
			header.getByRole("link", { name: /^(Sign in|Start free)$/ }).filter({
				visible: true,
			}),
		).toHaveCount(0);

		// Signed out in the app (cookie cleared) → back on the next visit.
		await context.clearCookies({ name: `${authCookiePrefix()}.signed_in` });
		await page.reload();
		if (isMobile) {
			await header.getByRole("button", { name: "Toggle menu" }).click();
		}
		await expect(
			header
				.getByRole("link", { name: "Start free" })
				.filter({ visible: true }),
		).toHaveCount(1);
		await expect(
			header.getByRole("link", { name: "Go to dashboard" }),
		).toHaveCount(0);
	});

	// The kit demo landing's hero and closing call to action follow the
	// hint too — an app with its own home page has its own CTAs.
	test("the demo landing's hero and closing CTA link to the dashboard", {
		tag: "@kit-demo",
	}, async ({ page, context, baseURL }) => {
		await setHint(context, baseURL, authCookiePrefix());
		await page.goto("/");
		const main = page.locator("main");
		await expect(
			main.getByRole("link", { name: "Go to dashboard" }),
		).toHaveCount(2);
		await expect(main.getByRole("link", { name: "Start free" })).toHaveCount(0);
	});

	test("another project's hint (port slot) is ignored", async ({
		page,
		context,
		baseURL,
	}) => {
		await setHint(context, baseURL, `${authCookiePrefix()}-other`);
		await page.goto("/");
		await expect(
			page.locator("header").getByRole("link", { name: "Go to dashboard" }),
		).toHaveCount(0);
	});
});
