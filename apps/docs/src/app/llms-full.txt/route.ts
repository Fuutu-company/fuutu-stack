import { appDocs } from "@/app-docs";
import { defaultLocale } from "@/i18n/config";
import { getLLMText, source } from "@/lib/source";

export const revalidate = false;

export async function GET() {
	// llms.txt convention: one canonical language, else every page appears twice.
	const scan = source
		.getPages(defaultLocale)
		.map((page) => getLLMText(page, appDocs.processMarkdown));
	const scanned = await Promise.all(scan);

	return new Response(scanned.join("\n\n"));
}
