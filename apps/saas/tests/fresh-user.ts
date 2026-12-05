import { config } from "@fuutu/config";
import {
	type APIRequestContext,
	type Browser,
	type BrowserContext,
	expect,
	type Page,
} from "@playwright/test";

/**
 * A brand-new user in its own browser context: signed up through the API,
 * no organization, onboarding not completed — the state of a real first
 * visit. `cleanup` deletes every organization the user owns, then the user
 * (through the seeded admin's request context).
 */
export async function createFreshUser(input: {
	browser: Browser;
	baseURL: string;
	admin: APIRequestContext;
	name?: string;
}): Promise<{
	page: Page;
	context: BrowserContext;
	email: string;
	cleanup: () => Promise<void>;
}> {
	const headers = { origin: new URL(input.baseURL).origin };
	const email = `e2e-fresh-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@fuutu.local`;
	const context = await input.browser.newContext({
		baseURL: input.baseURL,
		storageState: { cookies: [], origins: [] },
	});
	// Same consent cookie the shared fixture sets — no banner in the way.
	await context.addCookies([
		{
			name: "fuutu.consent.v1",
			value: "granted",
			url: input.baseURL,
		},
	]);
	const signUp = await context.request.post("/api/auth/sign-up/email", {
		data: {
			email,
			password: "FreshPassword!2345",
			name: input.name ?? "Fresh User",
		},
		headers,
	});
	expect(signUp.ok(), await signUp.text()).toBe(true);
	const userId = ((await signUp.json()) as { user: { id: string } }).user.id;
	const page = await context.newPage();

	const cleanup = async () => {
		try {
			const list = await context.request.get("/api/auth/organization/list");
			const orgs = list.ok()
				? ((await list.json()) as { id: string }[] | null)
				: null;
			for (const org of orgs ?? []) {
				await context.request.delete(`/api/organizations/${org.id}`, {
					headers,
				});
			}
			await input.admin.delete(`/api/admin/users/${userId}`, {
				data: { reason: "E2E cleanup", confirmEmail: email },
				headers,
			});
		} finally {
			await context.close();
		}
	};

	return { page, context, email, cleanup };
}

/** Walks a fresh user through onboarding without creating an organization. */
export async function finishOnboardingWithoutOrg(page: Page): Promise<void> {
	await page.goto("/onboarding");
	await page.getByRole("button", { name: /continue/i }).click();
	await page.getByRole("button", { name: /skip for now/i }).click();
	await page.getByRole("button", { name: /go to dashboard/i }).click();
	await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
}

/**
 * Walks a fresh user who already belongs to an organization through
 * onboarding. Forced organizations mode leaves the org step out, so the
 * member starts at the profile step; "on" counts the org step as reached
 * and resumes after it, on the last step.
 */
export async function finishOnboardingAsOrgMember(page: Page): Promise<void> {
	await page.goto("/onboarding");
	if (config.features.organizationsMode === "forced") {
		await page.getByRole("button", { name: /continue/i }).click();
	}
	await page.getByRole("button", { name: /go to dashboard/i }).click();
	await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
}

/**
 * Marks the current document; `expectNoReload` fails when a full page load
 * replaced it since — the state must update in place, not via a reload.
 */
export async function markDocument(page: Page): Promise<void> {
	await page.evaluate(() => {
		(window as Window & { __e2eDocument?: boolean }).__e2eDocument = true;
	});
}

export async function expectNoReload(page: Page): Promise<void> {
	const marked = await page.evaluate(
		() => (window as Window & { __e2eDocument?: boolean }).__e2eDocument,
	);
	expect(marked, "the page reloaded instead of updating in place").toBe(true);
}

/**
 * Right after creating an org, without a reload: the switcher names it,
 * its menu lists it, and it is the session's active organization.
 */
export async function expectActiveOrg(
	page: Page,
	org: { name: string; slug: string },
): Promise<void> {
	const header = page.locator('[data-sidebar="header"]');
	await expect(header).toContainText(org.name);
	await expect
		.poll(() =>
			page.evaluate(async () => {
				const res = await fetch("/api/auth/organization/get-full-organization");
				const active = (await res.json()) as { slug?: string } | null;
				return active?.slug ?? null;
			}),
		)
		.toBe(org.slug);
	await header.getByRole("button").first().click();
	await expect(
		page.getByRole("menuitem", { name: new RegExp(org.name) }),
	).toBeVisible();
	await page.keyboard.press("Escape");
	await expectNoReload(page);
}
