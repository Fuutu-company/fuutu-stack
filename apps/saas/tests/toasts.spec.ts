import { consentBannerVisible } from "@fuutu/analytics";
import { config } from "@fuutu/config";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { enCopy, orgSettingsCopy } from "./kit-catalog";

// Toasts (AppToaster in the root layout): top right, just below the header,
// on every width. No spot of the screen is free of page controls on every
// page, so a toast lets the pointer through to the page under it: only its
// buttons (close, action, cancel) take clicks, and the toast pauses only
// while the pointer is on one of them or it has keyboard focus.

const ORGS_ON = config.features.organizationsMode !== "off";
const MEMBERS = "/organizations/acme/settings/members";
const ORG_CHAT = "/organizations/acme/chat";

const WIDTHS = [
	{ width: 390, height: 844 },
	{ width: 768, height: 1024 },
	{ width: 1440, height: 900 },
] as const;

type Box = { x: number; y: number; width: number; height: number };

const intersects = (a: Box, b: Box) =>
	a.x < b.x + b.width &&
	b.x < a.x + a.width &&
	a.y < b.y + b.height &&
	b.y < a.y + a.height;

const CONTROLS =
	"button, a, input, textarea, [role='combobox'], [role='button']";

/** Visible controls matched by `scope` whose box intersects `box`. */
async function controlsUnder(scope: Locator, box: Box): Promise<string[]> {
	return scope.evaluateAll(
		(nodes, b) =>
			nodes
				.filter((el) => {
					const r = el.getBoundingClientRect();
					return (
						r.width > 0 &&
						r.height > 0 &&
						r.left < b.x + b.width &&
						b.x < r.right &&
						r.top < b.y + b.height &&
						b.y < r.bottom
					);
				})
				.map((el) => el.outerHTML.slice(0, 80)),
		box,
	);
}

/**
 * The app's top bar: the desktop header or the mobile one, whichever is
 * shown. Pages may have headers of their own further down (the chat's
 * toolbar); those are page content.
 */
const topBarControls = (page: Page) =>
	page.locator("header").filter({ visible: true }).first().locator(CONTROLS);

/**
 * Fails the unread-count poll (every signed-in page has the bell), so the
 * query provider shows its error toast with a Retry action.
 */
async function failUnreadCount(page: Page) {
	const state = { failing: true, requests: 0 };
	await page.route("**/api/rpc/notifications/unreadCount", async (route) => {
		state.requests += 1;
		if (!state.failing) return route.continue();
		return route.fulfill({
			status: 500,
			contentType: "application/json",
			body: JSON.stringify({
				json: {
					defined: false,
					code: "INTERNAL_SERVER_ERROR",
					status: 500,
					message: "Internal server error",
				},
			}),
		});
	});
	return {
		state,
		recover: () => {
			state.failing = false;
		},
	};
}

const errorToast = (page: Page) =>
	page
		.locator("[data-sonner-toast]")
		.filter({
			hasText: enCopy("common/common.json", "common.errors.somethingWentWrong"),
		})
		.first();

for (const viewport of WIDTHS) {
	test.describe(`toasts at ${viewport.width}px`, () => {
		test.use({ viewport });

		test("a toast stays clear of the header, the consent banner and the chat composer, and its action works", async ({
			page,
		}) => {
			test.setTimeout(90_000);
			// Show the consent banner: drop the fixture's consent cookie.
			await page.addInitScript(() => {
				// biome-ignore lint/suspicious/noDocumentCookie: runs before the app, Cookie Store API unavailable
				document.cookie = "fuutu.consent.v1=; Max-Age=0; path=/";
			});
			const { state, recover } = await failUnreadCount(page);
			const composer = page.getByRole("textbox", {
				name: /message the assistant/i,
			});
			if (config.features.aiChat) {
				// A conversation pins the composer to the bottom of the screen.
				await page.goto(ORG_CHAT);
				await expect(composer).toBeEnabled({ timeout: 15_000 });
				await composer.fill("Hello");
				await composer.press("Enter");
				await expect(page).toHaveURL(/[?&]c=[a-z0-9]+/, { timeout: 15_000 });
			} else {
				await page.goto(
					ORGS_ON ? "/organizations/acme/dashboard" : "/dashboard",
				);
			}

			const toast = errorToast(page);
			await expect(toast).toBeVisible({ timeout: 30_000 });
			const box = await toast.boundingBox();
			if (!box) throw new Error("toast has no box");

			expect(await controlsUnder(topBarControls(page), box)).toEqual([]);
			// The banner shows wherever the analytics config turns it on.
			if (consentBannerVisible()) {
				const banner = page.getByRole("dialog", { name: /analytics/i });
				await expect(banner).toBeVisible();
				const bannerBox = await banner.boundingBox();
				expect(bannerBox && intersects(box, bannerBox)).toBe(false);
			}
			if (config.features.aiChat) {
				const form = page.locator("form").filter({ has: composer });
				expect(await controlsUnder(form.locator(CONTROLS), box)).toEqual([]);
			}

			// The action button takes the click (the toast's body does not).
			const before = state.requests;
			recover();
			await toast
				.getByRole("button", {
					name: enCopy("common/common.json", "common.errors.retry"),
				})
				.click();
			await expect.poll(() => state.requests).toBeGreaterThan(before);
			await expect(toast).toBeHidden({ timeout: 10_000 });
		});

		test("a click on the control under a toast lands, and the toast still closes on its own", async ({
			page,
		}) => {
			test.skip(!ORGS_ON, "The members page needs organizations");
			test.setTimeout(60_000);
			const first = `qa-toast-a-${Date.now()}@fuutu.local`;
			const second = `qa-toast-b-${Date.now()}@fuutu.local`;
			await page.goto(MEMBERS);
			const emailInput = page.getByPlaceholder(/teammate@company\.com/i);
			await expect(emailInput).toBeVisible({ timeout: 10_000 });
			const invite = page.getByRole("button", { name: /^invite$/i });
			await emailInput.fill(first);
			await invite.click();

			const toast = page
				.locator("[data-sonner-toast]")
				.filter({ hasText: orgSettingsCopy("inviteSent", { email: first }) });
			await expect(toast).toBeVisible({ timeout: 10_000 });
			const box = await toast.boundingBox();
			const inviteBox = await invite.boundingBox();
			const inputBox = await emailInput.boundingBox();
			if (!box || !inviteBox || !inputBox) throw new Error("no box");

			// The toast sits on the invite form at every width (on Invite from
			// 768 px, on the email field on phones), and the click goes through.
			const target = intersects(box, inviteBox) ? inviteBox : inputBox;
			expect(intersects(box, target)).toBe(true);
			// The middle of the overlap (a pill's corner is not part of it).
			const left = Math.max(box.x, target.x);
			const top = Math.max(box.y, target.y);
			const x =
				(left + Math.min(box.x + box.width, target.x + target.width)) / 2;
			const y =
				(top + Math.min(box.y + box.height, target.y + target.height)) / 2;
			await emailInput.fill(second);
			await expect(invite).toBeEnabled();
			await page.mouse.click(x, y);
			if (target === inviteBox) {
				await expect(
					page.getByText(orgSettingsCopy("inviteSent", { email: second })),
				).toBeVisible({ timeout: 10_000 });
			} else {
				await expect(emailInput).toBeFocused();
				await invite.click();
			}

			// The pointer rests where it clicked, on the toast: no pause.
			await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, {
				timeout: 15_000,
			});

			for (const email of [first, second]) {
				const row = page
					.getByRole("main")
					.getByRole("listitem")
					.filter({ hasText: email });
				await row
					.getByRole("button", { name: orgSettingsCopy("cancelInvite") })
					.click();
				await page
					.getByRole("dialog")
					.getByRole("button", { name: orgSettingsCopy("cancelInviteConfirm") })
					.click();
				await expect(row).toHaveCount(0, { timeout: 10_000 });
			}
		});
	});
}

test("the keyboard reaches a toast's close and action buttons, and focus pauses it", async ({
	page,
}) => {
	test.setTimeout(60_000);
	const { recover } = await failUnreadCount(page);
	await page.goto(ORGS_ON ? "/organizations/acme/dashboard" : "/dashboard");
	const toast = errorToast(page);
	await expect(toast).toBeVisible({ timeout: 30_000 });

	// Sonner's hotkey (Alt+T) moves focus to the toasts; Tab walks them.
	await page.keyboard.press("Alt+KeyT");
	const retryLabel = enCopy("common/common.json", "common.errors.retry");
	const reached: string[] = [];
	for (let i = 0; i < 6 && !reached.includes(retryLabel); i++) {
		await page.keyboard.press("Tab");
		const focused = await page.evaluate(() => {
			const el = document.activeElement;
			if (!el?.closest("[data-sonner-toast]")) return null;
			if (el.matches("[data-close-button]")) return "close";
			return el.matches("button") ? el.textContent : null;
		});
		if (focused) reached.push(focused);
	}
	expect(reached).toEqual(["close", retryLabel]);
	// Focus inside the toast pauses it past its 4 s lifetime.
	await page.waitForTimeout(5_000);
	await expect(toast).toBeVisible();
	// Enter on the focused Retry runs the action.
	recover();
	await page.keyboard.press("Enter");
	await expect(toast).toBeHidden({ timeout: 10_000 });
});
