import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * One language menu: SaaS, marketing and docs render the presentational
 * `@fuutu/ui` `LocaleSwitcher` and keep their own switching mechanism.
 * Marketing and docs must stay URL-based (locale-prefixed routes for SEO);
 * the SaaS app has no locale in its URLs and reloads after setting the cookie.
 */

const REPO = join(import.meta.dirname, "../../../..");

const SAAS = "apps/saas/src/modules/shared/components/locale-switcher.tsx";
const MARKETING =
	"apps/marketing/src/modules/shared/components/locale-switcher.tsx";
const DOCS = "apps/docs/src/components/language-select.tsx";
const WIRINGS = [SAAS, MARKETING, DOCS];

const read = (file: string) => readFileSync(join(REPO, file), "utf8");

function sourceFiles(dir: string, out: string[] = []): string[] {
	for (const entry of readdirSync(dir)) {
		if (entry === "node_modules" || entry.startsWith(".")) continue;
		const path = join(dir, entry);
		if (statSync(path).isDirectory()) sourceFiles(path, out);
		else if (/\.tsx?$/.test(entry)) out.push(path);
	}
	return out;
}

describe("locale switcher wiring", () => {
	it.each(WIRINGS)("%s renders the shared menu", (file) => {
		const source = read(file);
		expect(source).toMatch(
			/import \{[^}]*\bLocaleSwitcher\b[^}]*\} from "@fuutu\/ui"/,
		);
		expect(source).toMatch(/labels=\{\{ trigger: t\(/);
		expect(source).toContain("hasMultipleLocales()");
	});

	it.each([MARKETING, DOCS])(
		"%s switches by URL (next-intl router, locale prefix)",
		(file) => {
			const source = read(file);
			expect(source).toMatch(/from "@\/navigation"/);
			expect(source).toMatch(/router\.replace\(pathname, \{ locale:/);
			expect(source).not.toContain("window.location.reload");
		},
	);

	it("the SaaS app switches by cookie and reloads", () => {
		const source = read(SAAS);
		expect(source).toContain("await setUserLocale(");
		expect(source).toContain("window.location.reload()");
	});

	it("only the wirings switch the locale", () => {
		const offenders = ["saas", "marketing", "docs"].flatMap((app) =>
			sourceFiles(join(REPO, "apps", app, "src"))
				.map((file) => file.slice(REPO.length + 1))
				.filter((file) => !WIRINGS.includes(file))
				.filter((file) => /\bsetUserLocale\(/.test(read(file)))
				.filter((file) => !/\/actions\/locale\.ts$/.test(file)),
		);
		expect(offenders).toEqual([]);
	});
});
