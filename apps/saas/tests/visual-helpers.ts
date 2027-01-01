import type { Locator, Page } from "@playwright/test";
import { test as base, expect } from "./fixtures";

/** Far in the future, so seeded data is always in the past and "x ago" states never flip. */
export const VISUAL_NOW = new Date("2030-01-01T12:00:00.000Z");

/** UI whose content depends on time, ids or other tests' data; every screenshot masks it. */
export const VOLATILE_SELECTOR = "[data-volatile]";

const VOLATILE_PLACEHOLDER = "0000-00-00 00:00:00";

type PageOptions = NonNullable<
	Parameters<ReturnType<typeof expect<Page>>["toHaveScreenshot"]>[0]
>;
type PageScreenshotOptions = Exclude<PageOptions, string>;
type VisualOptions = Omit<PageScreenshotOptions, "mask"> & { mask?: Locator[] };

/**
 * Volatile elements also get a constant text: masking hides pixels, but a longer value still shifts
 * the layout. The observer also catches rows that arrive late from client queries.
 */
export const test = base.extend({
	page: async ({ page }, use) => {
		await page.clock.setFixedTime(VISUAL_NOW);
		await page.addInitScript(
			([selector, placeholder]) => {
				const apply = () => {
					for (const el of document.querySelectorAll(selector)) {
						if (el.textContent !== placeholder) el.textContent = placeholder;
					}
				};
				window.addEventListener("load", () => {
					apply();
					new MutationObserver(apply).observe(document.documentElement, {
						subtree: true,
						childList: true,
						characterData: true,
						attributes: true,
						attributeFilter: ["data-volatile"],
					});
				});
			},
			[VOLATILE_SELECTOR, VOLATILE_PLACEHOLDER],
		);
		await use(page);
	},
});

export { expect };

/** For UI that cannot carry the attribute itself. */
export async function markVolatile(locator: Locator) {
	await locator.evaluateAll((els) => {
		for (const el of els) el.setAttribute("data-volatile", "");
	});
}

/**
 * For text known before navigation (a random test email): marks its elements on every render.
 * A one-off `markVolatile` is lost when hydration replaces the element.
 */
export async function markVolatileText(page: Page, text: string) {
	await page.addInitScript((value) => {
		const mark = () => {
			for (const el of document.querySelectorAll("body *")) {
				if (el.childElementCount === 0 && el.textContent?.includes(value)) {
					el.setAttribute("data-volatile", "");
				}
			}
		};
		window.addEventListener("load", () => {
			mark();
			new MutationObserver(mark).observe(document.documentElement, {
				subtree: true,
				childList: true,
				characterData: true,
			});
		});
	}, text);
}

/** The one way to take a screenshot in visual specs. */
export async function expectVisual(
	target: Page | Locator,
	name: string,
	{ mask = [], ...options }: VisualOptions = {},
) {
	const page = isLocator(target) ? target.page() : target;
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
