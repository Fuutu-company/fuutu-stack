import { getPostCoverAlt, posts } from "@fuutu/content";
import { isKitRouteEnabled } from "../src/lib/kit-routes";
import { expect, test } from "./fixtures";
import { LOCALES, localePrefix } from "./locales";

/**
 * Post covers (`frontmatter.cover`): card image on the list, hero on the
 * post page, cover in the OG image. Runs on whatever posts the app
 * publishes — a post without a cover must render no cover frame.
 */

const published = posts.filter((post) => !post.frontmatter.draft);
const withCover = published.filter((post) => post.frontmatter.cover);
const withoutCover = published.filter((post) => !post.frontmatter.cover);

test.beforeEach(() => {
	test.skip(!isKitRouteEnabled("blog"), "blog switched off in appKitRoutes");
});

for (const locale of LOCALES) {
	const prefix = localePrefix(locale);

	for (const post of withCover) {
		const cover = post.frontmatter.cover;
		if (!cover) continue;
		const alt = getPostCoverAlt(cover, locale);

		test(`${locale}: /blog shows the cover of "${post.slug}" with its alt text`, async ({
			page,
		}) => {
			await page.goto(`${prefix}/blog`);
			const card = page.locator("li", {
				has: page.locator(`a[href$="/blog/${post.slug}"]`),
			});
			const img = card.locator('[data-slot="post-cover"] img');
			await expect(img).toHaveAttribute("alt", alt);
			await expect(img).toHaveAttribute("loading", "lazy");
			await img.scrollIntoViewIfNeeded();
			await expect
				.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth))
				.toBeGreaterThan(0);
		});

		test(`${locale}: /blog/${post.slug} shows the cover as hero`, async ({
			page,
		}) => {
			await page.goto(`${prefix}/blog/${post.slug}`);
			const img = page.locator('article [data-slot="post-cover"] img');
			await expect(img).toHaveAttribute("alt", alt);
			await expect
				.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth))
				.toBeGreaterThan(0);
			if (cover.credit) {
				await expect(page.locator("article figcaption")).toContainText(
					cover.credit,
				);
			}
		});
	}

	for (const post of [...withCover, ...withoutCover]) {
		test(`${locale}: OG image of "${post.slug}" renders`, async ({
			page,
			request,
		}) => {
			await page.goto(`${prefix}/blog/${post.slug}`);
			const ogUrl = await page
				.locator('meta[property="og:image"]')
				.first()
				.getAttribute("content");
			expect(ogUrl).toBeTruthy();
			// A direct URL: no redirect on the way (QA B22: `/en/…` → 307).
			const { pathname } = new URL(ogUrl ?? "");
			expect(pathname).toBe(`${prefix}/blog/${post.slug}/og`);
			const res = await request.get(pathname, { maxRedirects: 0 });
			expect(res.status()).toBe(200);
			expect(res.headers()["content-type"]).toContain("image/png");
			// Twitter shows the post's card too, not the generic site image.
			await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute(
				"content",
				ogUrl ?? "",
			);
		});
	}

	for (const post of withoutCover) {
		test(`${locale}: "${post.slug}" without cover renders no cover frame`, async ({
			page,
		}) => {
			await page.goto(`${prefix}/blog/${post.slug}`);
			await expect(page.locator('[data-slot="post-cover"]')).toHaveCount(0);
		});
	}
}
