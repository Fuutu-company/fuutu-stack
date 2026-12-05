import {
	DocsBody,
	DocsDescription,
	DocsPage,
	DocsTitle,
} from "fumadocs-ui/layouts/docs/page";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Link } from "@/navigation";

export async function generateMetadata(): Promise<Metadata> {
	const t = await getTranslations("notFound");
	return { title: t("title"), description: t("description") };
}

/** An unknown docs page: its own title and text, inside the docs layout. */
export default async function DocsNotFound() {
	const t = await getTranslations("notFound");
	return (
		<DocsPage>
			<DocsTitle>{t("title")}</DocsTitle>
			<DocsDescription>{t("description")}</DocsDescription>
			<DocsBody>
				<Link href="/docs">{t("cta")}</Link>
			</DocsBody>
		</DocsPage>
	);
}
