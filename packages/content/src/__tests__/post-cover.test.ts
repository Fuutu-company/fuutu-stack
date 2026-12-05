import type { ComponentType } from "react";
import { describe, expect, it } from "vitest";
import { applyAppContent } from "../content-extensions";
import type { PostCover, PostEntry } from "../index";
import { getPostCoverAlt } from "../post-cover";
import { postFrontmatterSchema } from "../post-frontmatter";

const Body: ComponentType = () => null;

const COVER: PostCover = {
	src: "/blog/example-cover.png",
	alt: { en: "Layered cards", de: "Gestapelte Karten" },
	credit: "Fuutu Team",
};

const frontmatter = (cover: unknown) => ({
	title: "Post",
	publishedAt: "2026-06-01",
	cover,
});

const post = (
	cover: PostCover | undefined,
	bodies: Record<string, ComponentType> = { en: Body, de: Body },
): PostEntry => ({
	slug: "with-cover",
	frontmatter: { title: "Post", publishedAt: "2026-06-01", cover },
	bodies,
});

describe("postFrontmatterSchema — cover", () => {
	it("accepts a post without a cover", () => {
		expect(postFrontmatterSchema.parse(frontmatter(undefined)).cover).toBe(
			undefined,
		);
	});

	it("accepts a local raster cover with alt per locale and a credit", () => {
		expect(postFrontmatterSchema.parse(frontmatter(COVER)).cover).toEqual(
			COVER,
		);
	});

	it.each([
		["/blog/cover.jpg"],
		["/blog/cover.jpeg"],
		["/blog/cover.webp"],
		["/blog/cover.avif"],
		["/blog/cover.svg"],
	])("accepts the image path %s", (src) => {
		expect(() =>
			postFrontmatterSchema.parse(frontmatter({ ...COVER, src })),
		).not.toThrow();
	});

	it.each([
		["https://example.com/cover.png", "remote URL"],
		["//example.com/cover.png", "protocol-relative URL"],
		["blog/cover.png", "relative path"],
		["/blog/../secret.png", "path traversal"],
		["/blog/cover.png?v=1", "query string"],
		["/blog/cover.gif", "unsupported format"],
	])("rejects %s (%s)", (src) => {
		expect(() =>
			postFrontmatterSchema.parse(frontmatter({ ...COVER, src })),
		).toThrow();
	});

	it("requires the canonical en alt text", () => {
		expect(() =>
			postFrontmatterSchema.parse(
				frontmatter({ ...COVER, alt: { de: "Gestapelte Karten" } }),
			),
		).toThrow(/en/);
	});

	it("rejects an empty alt text", () => {
		expect(() =>
			postFrontmatterSchema.parse(
				frontmatter({ ...COVER, alt: { en: "Cards", de: "" } }),
			),
		).toThrow();
	});

	it("accepts a blur placeholder only as an image data URL", () => {
		expect(() =>
			postFrontmatterSchema.parse(
				frontmatter({ ...COVER, blurDataUrl: "data:image/png;base64,AAAA" }),
			),
		).not.toThrow();
		expect(() =>
			postFrontmatterSchema.parse(
				frontmatter({ ...COVER, blurDataUrl: "https://example.com/blur.png" }),
			),
		).toThrow();
	});
});

describe("applyAppContent — cover locale pairing", () => {
	it("accepts a cover with an alt text for every body locale", () => {
		expect(() => applyAppContent([post(COVER)], {})).not.toThrow();
	});

	it("rejects a kit post whose cover misses the alt text of a body locale", () => {
		expect(() =>
			applyAppContent([post({ ...COVER, alt: { en: "Cards" } })], {}),
		).toThrow(/with-cover.*de/);
	});

	it("rejects an extra post whose cover misses the alt text of a body locale", () => {
		expect(() =>
			applyAppContent([], {
				extraPosts: [post({ ...COVER, alt: { en: "Cards" } })],
			}),
		).toThrow(/with-cover.*de/);
	});

	it("posts without a cover need no alt texts", () => {
		expect(() => applyAppContent([post(undefined)], {})).not.toThrow();
	});
});

describe("getPostCoverAlt", () => {
	it("returns the alt text of the requested locale", () => {
		expect(getPostCoverAlt(COVER, "de")).toBe("Gestapelte Karten");
	});

	it("falls back to en for an unknown locale", () => {
		expect(getPostCoverAlt(COVER, "fr")).toBe("Layered cards");
	});

	it("ignores prototype keys", () => {
		expect(getPostCoverAlt(COVER, "__proto__")).toBe("Layered cards");
		expect(getPostCoverAlt(COVER, "constructor")).toBe("Layered cards");
	});
});
