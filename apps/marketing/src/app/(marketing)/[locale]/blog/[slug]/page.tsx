import { config } from "@fuutu/config";
import { getPost, getPostBody, getPostText, posts } from "@fuutu/content";
import { cn } from "@fuutu/utils/cn";
import { PageIntro } from "@shared/components/page-intro";
import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { appMarketing } from "@/app-marketing";
import { localeUrl } from "@/lib/locale-url";
import { pageMetadata, withAppMetadata } from "@/lib/page-metadata";
import { PostCoverImage } from "@/modules/marketing/blog/post-cover-image";
import { Link } from "@/navigation";

interface BlogPostPageProps {
	params: Promise<{ locale: string; slug: string }>;
}

// Unlisted slugs are a plain 404 — even when the list is empty, where an
// on-demand not-found render would turn the static route dynamic (500).
export const dynamicParams = false;

export function generateStaticParams() {
	return posts
		.filter((p) => !p.frontmatter.draft)
		.map((post) => ({ slug: post.slug }));
}

export async function generateMetadata({
	params,
}: BlogPostPageProps): Promise<Metadata> {
	const { locale, slug } = await params;
	const post = getPost(slug);
	if (!post || post.frontmatter.draft) {
		const t = await getTranslations({ locale, namespace: "notFound" });
		return { title: t("title") };
	}
	const blogT = await getTranslations({ locale, namespace: "blog" });
	const text = getPostText(post, locale);
	return withAppMetadata(
		pageMetadata({
			locale,
			path: `/blog/${slug}`,
			title: text.title,
			description: text.description,
			// The post's own OG card (`og/route.tsx`), for Open Graph and Twitter.
			ogImage: {
				url: localeUrl("", locale, `/blog/${slug}/og`),
				alt: `${config.app.name} — ${blogT("title")}`,
			},
		}),
		appMarketing.metadata?.blogPost,
		locale,
		{ slug },
	);
}

export default async function BlogPostPage({ params }: BlogPostPageProps) {
	const { locale, slug } = await params;
	setRequestLocale(locale);
	const t = await getTranslations("blog");

	const post = getPost(slug);
	if (!post || post.frontmatter.draft) notFound();

	const publishedAt = new Intl.DateTimeFormat(locale, {
		dateStyle: "long",
	}).format(new Date(post.frontmatter.publishedAt));
	const authors = post.frontmatter.authors ?? [];
	const { cover } = post.frontmatter;
	const text = getPostText(post, locale);

	const Body = getPostBody(post, locale);

	return (
		<article className="mx-auto max-w-3xl px-4 pt-12 sm:px-6 md:pt-20">
			<PageIntro
				before={
					<Link
						href="/blog"
						className="inline-flex w-fit items-center gap-1.5 font-semibold text-muted-foreground text-sm underline-offset-4 hover:text-foreground hover:underline"
					>
						<ArrowLeft aria-hidden="true" className="size-4" />
						{t("backToList")}
					</Link>
				}
				title={text.title}
				description={text.description}
			>
				<p className="text-muted-foreground text-sm">
					<time dateTime={post.frontmatter.publishedAt}>{publishedAt}</time>
					{authors.length > 0 ? ` · ${authors.join(", ")}` : null}
				</p>
			</PageIntro>
			{cover ? (
				<figure className="mt-10 md:mt-12">
					<PostCoverImage
						cover={cover}
						locale={locale}
						sizes="(min-width: 768px) 720px, calc(100vw - 2rem)"
						eager
						className="rounded-2xl"
					/>
					{cover.credit ? (
						<figcaption className="mt-3 text-muted-foreground text-sm">
							{t("coverCredit", { credit: cover.credit })}
						</figcaption>
					) : null}
				</figure>
			) : null}
			<div
				className={cn(
					"prose",
					cover ? "mt-10" : "mt-12 border-border border-t pt-10",
				)}
			>
				<Body />
			</div>
		</article>
	);
}
