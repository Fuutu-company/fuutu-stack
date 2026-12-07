import { test as base, expect } from "@playwright/test";

/**
 * Pre-accepts the consent banner, hides the React Query DevTools button (it intercepts clicks), and
 * attaches the browser console to the report of a failed or retried test.
 */
export const test = base.extend({
	page: async ({ page }, use, testInfo) => {
		const started = Date.now();
		const lines: string[] = [];
		const stamp = () => `+${Date.now() - started}ms`;
		page.on("console", (message) => {
			lines.push(
				`${stamp()} console.${message.type()} ${message.location().url} ${message.text()}`,
			);
		});
		page.on("pageerror", (error) => {
			lines.push(`${stamp()} pageerror ${error.stack ?? error.message}`);
		});
		await page.addInitScript(() => {
			// biome-ignore lint/suspicious/noDocumentCookie: addInitScript runs before DOMContentLoaded, Cookie Store API unavailable
			document.cookie = "fuutu.consent.v1=granted; path=/; SameSite=Lax";
			(
				window as Window & { __PLAYWRIGHT_TEST__?: boolean }
			).__PLAYWRIGHT_TEST__ = true;
			const style = document.createElement("style");
			style.textContent =
				".tsqd-parent-container { display: none !important; } .tsqd-parent-container * { pointer-events: none !important; }";
			// document.head and documentElement may both be null this early; DevTools does not exist yet anyway.
			(document.head || document.documentElement)?.appendChild(style);
		});
		await use(page);
		if (testInfo.status !== testInfo.expectedStatus || testInfo.retry > 0) {
			await testInfo.attach("browser-console", {
				body: lines.length > 0 ? lines.join("\n") : "(no console output)",
				contentType: "text/plain",
			});
		}
	},
});

export { expect };
