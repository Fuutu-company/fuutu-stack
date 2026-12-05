import { expect, test } from "./fixtures";

/**
 * Motion system (DESIGN.md §Motion): the tokens and their off switch, the
 * button pending → success states, the sliding tab indicator, and route
 * skeletons that never show a second "Loading…" state.
 */

const durationBase = () =>
	getComputedStyle(document.documentElement)
		.getPropertyValue("--duration-base")
		.trim();

test.describe("motion system", () => {
	test("tokens are live and turn off under reduced motion or data-motion=off", async ({
		page,
	}) => {
		await page.emulateMedia({ reducedMotion: "no-preference" });
		await page.goto("/design");
		expect(["220ms", ".22s", "0.22s"]).toContain(
			await page.evaluate(durationBase),
		);

		await page.evaluate(() => {
			document.documentElement.dataset.motion = "off";
		});
		expect(["0ms", "0s"]).toContain(await page.evaluate(durationBase));

		await page.evaluate(() => {
			delete document.documentElement.dataset.motion;
		});
		await page.emulateMedia({ reducedMotion: "reduce" });
		expect(["0ms", "0s"]).toContain(await page.evaluate(durationBase));
	});

	test("the /design Motion section lists every duration token", async ({
		page,
	}) => {
		await page.goto("/design");
		const section = page.locator("section#motion");
		await expect(section).toBeVisible({ timeout: 10_000 });
		await expect(
			section.locator("[data-testid='motion-durations'] li"),
		).toHaveCount(6);
	});

	test("the tab indicator sits under the active tab after a switch", async ({
		page,
	}) => {
		await page.goto("/design");
		const section = page.locator("section#motion");
		const list = section.getByRole("tablist");
		await expect(list).toBeVisible({ timeout: 10_000 });
		await list.getByRole("tab").nth(1).click();
		const active = list.getByRole("tab", { selected: true });
		const indicator = list.locator("[data-slot='tabs-indicator']");
		await expect(indicator).toBeVisible();
		await expect
			.poll(async () => {
				const [a, b] = await Promise.all([
					active.boundingBox(),
					indicator.boundingBox(),
				]);
				return a && b
					? Math.round(Math.abs(a.x - b.x) + Math.abs(a.width - b.width))
					: -1;
			})
			.toBeLessThanOrEqual(1);
	});

	test("a save button goes pending, then shows success, at the same width", async ({
		page,
	}) => {
		// Hold the request so the pending state is observable.
		await page.route("**/api/auth/update-user", async (route) => {
			await new Promise((r) => setTimeout(r, 600));
			await route.continue();
		});
		await page.goto("/settings");
		const save = page
			.locator("form")
			.filter({ has: page.locator("#name") })
			.locator("button[type='submit']");
		await expect(save).toBeVisible({ timeout: 10_000 });
		const before = (await save.boundingBox())?.width;
		await save.click();
		await expect(save).toHaveAttribute("data-status", "pending");
		await expect(save).toHaveAttribute("aria-busy", "true");
		expect((await save.boundingBox())?.width).toBe(before);
		await expect(save).toHaveAttribute("data-status", "success", {
			timeout: 10_000,
		});
		await expect(save).toHaveAttribute("data-status", "idle", {
			timeout: 5_000,
		});
	});

	test("members page shows one skeleton while loading, never a Loading… text", async ({
		page,
	}) => {
		// Slow the organization request: the page's own pending state shows.
		await page.route(
			"**/api/auth/organization/get-full-organization*",
			async (route) => {
				await new Promise((r) => setTimeout(r, 800));
				await route.continue();
			},
		);
		await page.goto("/organizations/acme/settings/members");
		await expect(page.locator("main [aria-busy='true']").first()).toBeVisible();
		await expect(page.getByText(/^Loading/)).toHaveCount(0);
		await expect(
			page.getByText(/admin@fuutu\.local|member@fuutu\.local/).first(),
		).toBeVisible({ timeout: 10_000 });
		await expect(page.locator("main [aria-busy='true']")).toHaveCount(0);
	});

	// Regression: while the org was still loading, these pages showed their
	// empty state ("No invoices yet", "No credit balances configured.") —
	// even for an org that has invoices — and then swapped to the skeleton.
	for (const { path, empty } of [
		{ path: "/organizations/acme/invoices", empty: "No invoices yet" },
		{
			path: "/organizations/acme/settings/credits",
			empty: "No credit balances configured.",
		},
	]) {
		test(`${path} keeps its skeleton, not the empty state, while the org loads`, async ({
			page,
		}) => {
			let release = () => {};
			const held = new Promise<void>((r) => {
				release = r;
			});
			await page.route(
				"**/api/auth/organization/get-full-organization*",
				async (route) => {
					await held;
					await route.continue();
				},
			);
			await page.goto(path);
			await expect(page.locator("main .animate-pulse").first()).toBeVisible({
				timeout: 10_000,
			});
			// Give the client component time to render its pending branch.
			await page.waitForTimeout(500);
			await expect(page.getByText(empty, { exact: true })).toHaveCount(0);
			await expect(page.locator("main .animate-pulse").first()).toBeVisible();
			release();
			// Then the page settles on its real content.
			await expect(page.locator("main .animate-pulse")).toHaveCount(0, {
				timeout: 10_000,
			});
		});
	}

	// Owner feedback (round 2): route transition + skeleton + reveal stacked
	// up. Navigations must not start a View Transition (it snapshots and
	// crossfades the whole page, shell included).
	test("a sidebar navigation swaps the page without a View Transition", async ({
		page,
	}) => {
		await page.addInitScript(() => {
			const w = window as unknown as { __vt: number };
			w.__vt = 0;
			const orig = Document.prototype.startViewTransition;
			if (orig) {
				Document.prototype.startViewTransition = function (
					...args: Parameters<typeof orig>
				) {
					w.__vt++;
					return orig.apply(this, args);
				};
			}
		});
		await page.goto("/dashboard");
		await expect(page.locator("main h1").first()).toBeVisible({
			timeout: 10_000,
		});
		// The dashboard used to opt into a route transition: leaving it
		// started one.
		// AI Chat: Notifications moved from the sidebar into the bell.
		await page.locator("[data-sidebar='sidebar'] a[href='/chat']").click();
		await page.waitForURL(/\/chat/);
		await expect(page.locator("main h1").first()).toBeVisible();
		expect(
			await page.evaluate(() => (window as unknown as { __vt: number }).__vt),
		).toBe(0);
	});

	test("a skeleton stays hidden for its delay: a fast load never flashes it", async ({
		page,
	}) => {
		await page.goto("/design");
		const section = page.locator("section#motion");
		const fast = section.getByRole("button", { name: "Fast load" });
		await expect(fast).toBeVisible({ timeout: 10_000 });
		await fast.scrollIntoViewIfNeeded();
		// Let the page's own loading skeletons settle: a skeleton mounting
		// right after a visible one left (a handoff) shows at once by design.
		await page.waitForTimeout(500);
		// Watch every skeleton the demo mounts, every frame, until it settles.
		const seen = await fast.evaluate(async (button: HTMLElement) => {
			const box = button.closest("div.space-y-3");
			let mounted = 0;
			let shown = 0;
			button.click();
			const start = performance.now();
			await new Promise<void>((done) => {
				const frame = () => {
					const sk = box?.querySelector("[data-slot='skeleton']");
					if (sk) {
						mounted++;
						if (getComputedStyle(sk).visibility === "visible") shown++;
					}
					if (performance.now() - start < 600) requestAnimationFrame(frame);
					else done();
				};
				requestAnimationFrame(frame);
			});
			return { mounted, shown };
		});
		expect(seen.mounted).toBeGreaterThan(0);
		expect(seen.shown).toBe(0);

		// A slow load shows the skeleton after the delay.
		await section.getByRole("button", { name: "Next page (slow)" }).click();
		await expect(
			section.locator("[data-slot='skeleton']").first(),
		).toBeVisible();
	});
});
