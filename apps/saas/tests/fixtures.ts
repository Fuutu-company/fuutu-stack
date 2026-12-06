import { test as base, expect } from "@playwright/test";

/**
 * Auto-accepts the analytics consent banner by setting a cookie
 * before any page loads. This prevents the banner from appearing
 * in screenshots and interfering with tests.
 *
 * Also hides the TanStack React Query DevTools floating button so it
 * doesn't intercept pointer events during E2E interactions.
 *
 * Records the page's browser console (every message type) and uncaught
 * errors, and attaches them to the report when a test fails or runs as a
 * retry — evidence for flakes that only happen in CI. Nothing is filtered
 * and nothing waits.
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
			// Flag to hide React Query DevTools in E2E tests
			(
				window as Window & { __PLAYWRIGHT_TEST__?: boolean }
			).__PLAYWRIGHT_TEST__ = true;
			const style = document.createElement("style");
			style.textContent =
				".tsqd-parent-container { display: none !important; } .tsqd-parent-container * { pointer-events: none !important; }";
			// document.head and documentElement may both be null during very
			// early page init (before <html> is parsed). Optional chaining skips
			// the injection silently — DevTools doesn't exist at this point anyway.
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
