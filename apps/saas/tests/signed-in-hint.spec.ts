import type { BrowserContext } from "@playwright/test";
import { expect, test } from "./fixtures";

/**
 * Signed-in hint (`authConfig.signedInHint`): sign-in sets a readable
 * `<prefix>.signed_in=1` cookie next to the session cookie — no token, no
 * user data — and sign-out removes it. The marketing navbar reads it
 * (apps/marketing tests/signed-in-hint.spec.ts).
 */

const hint = async (context: BrowserContext) =>
	(await context.cookies()).find((cookie) =>
		cookie.name.endsWith(".signed_in"),
	);

test.describe("signed-in hint cookie", () => {
	test.use({ storageState: { cookies: [], origins: [] } });

	test("is set on sign-in and removed on sign-out", async ({
		page,
		context,
	}) => {
		await page.goto("/auth/sign-in");
		expect(await hint(context)).toBeUndefined();

		await page.getByLabel("Email").fill("admin@fuutu.local");
		await page.getByLabel("Password").fill("DevPassword!2345");
		await page.getByLabel("Password").press("Enter");
		await expect(page).toHaveURL(/\/dashboard|\/onboarding/);

		const cookie = await hint(context);
		expect(cookie).toMatchObject({ value: "1", httpOnly: false, path: "/" });
		expect(cookie?.sameSite).toBe("Lax");
		// Lives as long as the session cookie, not just the browser session.
		expect(cookie?.expires).toBeGreaterThan(Date.now() / 1000);
		// Readable by client JS (the marketing site reads it this way).
		expect(await page.evaluate(() => document.cookie)).toContain(
			`${cookie?.name}=1`,
		);

		// Signs out this browser's session only (fresh context).
		const res = await page.request.post("/api/auth/sign-out", {
			headers: { origin: new URL(page.url()).origin },
			data: {},
		});
		expect(res.ok()).toBe(true);
		expect(await hint(context)).toBeUndefined();
	});
});
