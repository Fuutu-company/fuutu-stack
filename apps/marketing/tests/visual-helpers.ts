import type { Locator, Page } from "@playwright/test";
import { test as base, expect, scrollThroughPage } from "./fixtures";

export const VISUAL_NOW = new Date("2030-01-01T12:00:00.000Z");

/** Marks time-dependent UI (e.g. the footer year); `expectVisual` masks it. */
export const VOLATILE_SELECTOR = "[data-volatile]";

type PageOptions = NonNullable<
	Parameters<ReturnType<typeof expect<Page>>["toHaveScreenshot"]>[0]
>;
type PageScreenshotOptions = Exclude<PageOptions, string>;
type VisualOptions = Omit<PageScreenshotOptions, "mask"> & { mask?: Locator[] };

export const test = base.extend({
	page: async ({ page }, use) => {
		await page.clock.setFixedTime(VISUAL_NOW);
		await use(page);
	},
});

export { expect, scrollThroughPage };

/** `animations: "disabled"` does not cover JS-driven layout changes, so wait for them. */
async function waitForStableLayout(page: Page) {
	await page.evaluate(async () => {
		const sleep = (ms: number) =>
			new Promise((resolve) => setTimeout(resolve, ms));
		let last = "";
		let stable = 0;
		for (let i = 0; i < 50 && stable < 5; i++) {
			const signature = [
				document.documentElement.scrollHeight,
				...[
					...document.querySelectorAll<HTMLElement>(
						"body [style*='opacity'], body [style*='transform']",
					),
				].map((el) => `${el.style.opacity}|${el.style.transform}`),
			].join(";");
			stable = signature === last ? stable + 1 : 0;
			last = signature;
			await sleep(100);
		}
	});
}

/** The one way to take a screenshot in visual specs. */
export async function expectVisual(
	target: Page | Locator,
	name: string,
	{ mask = [], ...options }: VisualOptions = {},
) {
	const page = isLocator(target) ? target.page() : target;
	await waitForStableLayout(page);
	const masks = [page.locator(VOLATILE_SELECTOR), ...mask];
	if (isLocator(target)) {
		await expect(target).toHaveScreenshot(name, { ...options, mask: masks });
		return;
	}
	await expect(target).toHaveScreenshot(name, { ...options, mask: masks });
}

function isLocator(target: Page | Locator): target is Locator {
	return typeof (target as Locator).page === "function";
}
