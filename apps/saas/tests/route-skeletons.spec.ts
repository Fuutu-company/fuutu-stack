import { config } from "@fuutu/config";
import type { Page } from "@playwright/test";
import { featureOff } from "./features";
import { expect, test } from "./fixtures";

/**
 * Soft navigation shows the target route's skeleton at once — its
 * `loading.tsx` is prefetched with the link — not after the server has
 * answered. The redirects of forced organizations mode sit in each route's
 * own `layout.tsx`, above that `loading.tsx`, so they still answer a real
 * 307 (organizations-forced.spec.ts); a `loading.tsx` above a redirect
 * would stream a 200 plus a meta refresh instead.
 *
 * The navigation's RSC request is held until the skeleton was seen, so the
 * skeleton can only come from the prefetch.
 */
const FORCED = config.features.organizationsMode === "forced";

/** Holds the navigation (not prefetch) RSC request for `pathname`. */
async function holdNavigation(
	page: Page,
	pathname: string,
): Promise<() => void> {
	let release = () => {};
	const released = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route(
		(url) => url.pathname === pathname && url.searchParams.has("_rsc"),
		async (route) => {
			if (!route.request().headers()["next-router-prefetch"]) await released;
			await route.continue();
		},
	);
	return release;
}

async function expectSkeletonFirst(
	page: Page,
	link: RegExp,
	pathname: string,
): Promise<void> {
	// Prefetches (the target's loading state) are done before the click.
	await page.waitForLoadState("networkidle");
	const release = await holdNavigation(page, pathname);
	await page.getByRole("link", { name: link }).first().click();
	await expect(
		page.getByTestId("route-skeleton"),
		`${pathname} shows its skeleton before the server answered`,
	).toBeVisible({ timeout: 5_000 });
	release();
	await expect(page).toHaveURL(new RegExp(`${pathname}$`));
	await expect(page.getByTestId("route-skeleton")).toHaveCount(0, {
		timeout: 15_000,
	});
}

test.describe("route skeletons on soft navigation", () => {
	test.skip(FORCED, "forced mode redirects these personal routes into an org");

	test.beforeEach(({ isMobile }) => {
		test.skip(isMobile, "the sidebar is a sheet on mobile");
	});

	test("/chat from the dashboard", async ({ page }) => {
		test.skip(...featureOff("aiChat"));
		await page.goto("/dashboard");
		await expectSkeletonFirst(page, /^ai chat$/i, "/chat");
	});

	test("/dashboard from the chat", async ({ page }) => {
		test.skip(...featureOff("aiChat"));
		await page.goto("/chat");
		await expectSkeletonFirst(page, /^dashboard$/i, "/dashboard");
	});

	test("/dashboard from the account settings", async ({ page }) => {
		await page.goto("/settings");
		await expectSkeletonFirst(page, /^dashboard$/i, "/dashboard");
	});

	test("an org's CRM from its dashboard", async ({ page }) => {
		test.skip(...featureOff("crm"));
		await page.goto("/organizations/acme/dashboard");
		await expectSkeletonFirst(page, /^crm$/i, "/organizations/acme/crm");
	});
});
