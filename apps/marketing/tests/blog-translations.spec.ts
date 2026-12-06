import { posts } from "@fuutu/content";
import { isKitRouteEnabled } from "../src/lib/kit-routes";
import { expect, test } from "./fixtures";
import { LOCALES, localePrefix } from "./locales";

/**
 * A post's title and description follow the page locale (QA B25: the DE
 * post showed the English title and intro above its German body). Runs on
 * whatever posts the app publishes; a post without `translations` for a
 * locale shows its canonical text there.
 */

const published = posts.filter((post) => !post.frontmatter.draft);

test.beforeEach(() => {
	test.skip(!isKitRouteEnabled("blog"), "blog switched off in appKitRoutes");
});

for (const locale of LOCALES) {
	const prefix = localePrefix(locale);
	for (const post of published) {
		// Written out by hand, not through the helper the pages use.
		const { frontmatter } = post;
		const own = frontmatter.translations?.[locale];
		const title = own?.title ?? frontmatter.title;
		const description = own ? own.description : frontmatter.description;

		test(`${locale}: "${post.slug}" shows its title and intro in the page language`, async ({
			page,
		}) => {
			await page.goto(`${prefix}/blog/${post.slug}`);
			await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
			if (description) {
				await expect(page.locator("article")).toContainText(description);
			}
			await expect(page).toHaveTitle(new RegExp(escapeRegExp(title)));
		});

		test(`${locale}: /blog lists "${post.slug}" in the page language`, async ({
			page,
		}) => {
			await page.goto(`${prefix}/blog`);
			await expect(
				page.getByRole("link", { name: title, exact: true }),
			).toBeVisible();
		});
	}
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
