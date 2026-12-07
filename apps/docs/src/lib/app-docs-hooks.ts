import { appDocsSource } from "../../app-docs-source";
import { docsContentDir } from "./docs-source-config";

const KIT_REPO = "https://github.com/Fuutu-company/fuutu-stack/blob/main";

/** Generated OpenAPI pages have no content file, so no kit GitHub link. */
export function resolveSourceUrl<Page extends { path: string; type?: string }>(
	page: Page,
	sourceUrl: ((page: Page) => string | null) | null | undefined,
): string | null {
	if (sourceUrl === null) return null;
	if (sourceUrl) return sourceUrl(page);
	if (page.type === "openapi") return null;
	return `${KIT_REPO}/apps/docs/${docsContentDir(appDocsSource)}/${page.path}`;
}

export async function processMarkdown<Page>(
	markdown: string,
	page: Page,
	hook:
		| ((markdown: string, page: Page) => string | Promise<string>)
		| undefined,
): Promise<string> {
	return hook ? await hook(markdown, page) : markdown;
}

export function resolveOgImageUrl<Page>(
	page: Page,
	kitUrl: string,
	hook: ((page: Page) => string) | undefined,
): string {
	return hook ? hook(page) : kitUrl;
}

export async function resolveOgFonts<Font>(
	fonts:
		| readonly Font[]
		| (() => readonly Font[] | Promise<readonly Font[]>)
		| undefined,
): Promise<Font[] | undefined> {
	if (!fonts) return undefined;
	return [...(typeof fonts === "function" ? await fonts() : fonts)];
}
