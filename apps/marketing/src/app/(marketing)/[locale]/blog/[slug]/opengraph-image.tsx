import { config } from "@fuutu/config";
import { getPost } from "@fuutu/content";
import { ImageResponse } from "next/og";
import { getTranslations } from "next-intl/server";
import { isKitRouteEnabled } from "@/lib/kit-routes";
import { loadPostCoverForOg } from "@/lib/post-cover-og";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

interface OgImageProps {
	params: Promise<{ locale: string; slug: string }>;
}

export async function generateImageMetadata({ params }: OgImageProps) {
	const { locale, slug } = await params;
	// Build-time collection calls this once with empty params; the real
	// per-post call happens at request time.
	if (!slug || !isKitRouteEnabled("blog")) return [];
	const t = await getTranslations({ locale, namespace: "blog" });
	return [{ id: slug, alt: `${config.app.name} — ${t("title")}` }];
}

// Colors mirror the light tokens in packages/config/brand.css (OG images need
// literal values): background, foreground, muted-foreground, area-users.
export default async function BlogOgImage({ params }: OgImageProps) {
	// Metadata routes sit outside the blog layout's gate: 404 here too.
	if (!isKitRouteEnabled("blog")) return new Response(null, { status: 404 });
	const { locale, slug } = await params;
	const t = await getTranslations({ locale, namespace: "blog" });
	const post = getPost(slug);
	// Drafts must not leak through OG tags — same gate as the page route.
	const visiblePost = post && !post.frontmatter.draft ? post : null;
	const title = visiblePost?.frontmatter.title ?? config.app.name;
	const description = visiblePost?.frontmatter.description ?? "";
	const cover = await loadPostCoverForOg(visiblePost?.frontmatter.cover);
	const badge = `${config.app.name} · ${t("title")}`;

	if (cover) {
		return new ImageResponse(
			<CoverCard cover={cover} badge={badge} title={title} />,
			{ ...size },
		);
	}

	return new ImageResponse(
		<div
			style={{
				width: "100%",
				height: "100%",
				display: "flex",
				flexDirection: "column",
				justifyContent: "space-between",
				padding: "72px",
				background: "#f0f4f7",
				color: "#151b24",
				fontFamily: "sans-serif",
			}}
		>
			<div style={{ display: "flex" }}>
				<div
					style={{
						fontSize: 28,
						fontWeight: 600,
						color: "#0d4768",
						background: "#b6e6ff",
						borderRadius: 999,
						padding: "10px 28px",
						display: "flex",
					}}
				>
					{badge}
				</div>
			</div>
			<div
				style={{
					display: "flex",
					flexDirection: "column",
					gap: 24,
				}}
			>
				<div
					style={{
						fontSize: 72,
						fontWeight: 800,
						lineHeight: 1.05,
						letterSpacing: "-0.02em",
						display: "flex",
					}}
				>
					{title}
				</div>
				{description ? (
					<div
						style={{
							fontSize: 32,
							color: "#545b66",
							lineHeight: 1.3,
							display: "flex",
						}}
					>
						{description.length > 160
							? `${description.slice(0, 157)}…`
							: description}
					</div>
				) : null}
			</div>
		</div>,
		{ ...size },
	);
}

/**
 * OG card for a post with a cover: the generated card's text on the left,
 * the cover framed at 16:9 on the right — readable whatever the image.
 * Colors: the light tokens listed above.
 */
function CoverCard({
	cover,
	badge,
	title,
}: {
	cover: string;
	badge: string;
	title: string;
}) {
	return (
		<div
			style={{
				width: "100%",
				height: "100%",
				display: "flex",
				alignItems: "center",
				gap: 56,
				padding: "72px",
				background: "#f0f4f7",
				color: "#151b24",
				fontFamily: "sans-serif",
			}}
		>
			<div
				style={{
					flex: 1,
					height: "100%",
					display: "flex",
					flexDirection: "column",
					justifyContent: "space-between",
				}}
			>
				<div style={{ display: "flex" }}>
					<div
						style={{
							fontSize: 26,
							fontWeight: 600,
							color: "#0d4768",
							background: "#b6e6ff",
							borderRadius: 999,
							padding: "10px 26px",
							display: "flex",
						}}
					>
						{badge}
					</div>
				</div>
				<div
					style={{
						fontSize: 60,
						fontWeight: 800,
						lineHeight: 1.08,
						letterSpacing: "-0.02em",
						display: "flex",
					}}
				>
					{title.length > 70 ? `${title.slice(0, 67)}…` : title}
				</div>
			</div>
			<img
				src={cover}
				alt=""
				width={560}
				height={315}
				style={{ borderRadius: 24, objectFit: "cover" }}
			/>
		</div>
	);
}
