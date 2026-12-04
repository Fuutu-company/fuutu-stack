import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Regression: marketing's root layout sets `<html lang dir>` on the server
 * only; a client-side locale switch keeps the root layout, so the document
 * announced the previous language until a reload. The locale layout mounts
 * `HtmlLocaleSync`, which follows next-intl's locale. E2E:
 * `apps/marketing/tests/smoke.spec.ts` ("<html lang> follows …").
 */

const MARKETING = join(import.meta.dirname, "../../../../apps/marketing/src");
const read = (path: string) => readFileSync(join(MARKETING, path), "utf8");

describe("marketing <html lang> on client-side locale switch", () => {
	it("the locale layout mounts HtmlLocaleSync", () => {
		const layout = read("app/(marketing)/[locale]/layout.tsx");
		expect(layout).toContain("<HtmlLocaleSync />");
	});

	it("HtmlLocaleSync sets lang and dir from the active locale", () => {
		const sync = read("modules/shared/components/html-locale-sync.tsx");
		expect(sync).toContain('"use client"');
		expect(sync).toMatch(/useLocale\(\)/);
		expect(sync).toMatch(/\.lang = locale/);
		expect(sync).toMatch(/\.dir = getDirection\(locale\)/);
	});
});
