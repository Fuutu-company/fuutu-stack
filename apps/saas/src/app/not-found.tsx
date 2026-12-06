import { Button } from "@fuutu/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

export async function generateMetadata(): Promise<Metadata> {
	const t = await getTranslations("common.notFound");
	return { title: t("title"), description: t("description") };
}

/**
 * Any unknown page, or an org the user cannot see (`notFound()` from a
 * layout): its own title and text instead of Next's default, and no app
 * shell — it must not show data of a page that does not exist for the user.
 */
export default async function NotFound() {
	const t = await getTranslations("common.notFound");
	return (
		<main className="flex min-h-svh flex-col items-center justify-center gap-4 px-4 text-center">
			<h1 className="font-semibold text-2xl">{t("title")}</h1>
			<p className="max-w-md text-muted-foreground">{t("description")}</p>
			<Button asChild>
				<Link href="/">{t("cta")}</Link>
			</Button>
		</main>
	);
}
