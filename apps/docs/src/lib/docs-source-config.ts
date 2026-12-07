import type {
	RehypeCodeOptions,
	StructureOptions,
} from "fumadocs-core/mdx-plugins";
import type { ZodRawShape } from "zod";

/** Config-time docs extensions, bundled by fumadocs-mdx at build time: no React or app imports. */
export interface AppDocsSource {
	/** Relative to `apps/docs`; holds `<locale>/…` page trees. */
	contentDir?: string;
	/** Zod shape merged into the kit frontmatter schema; same name overrides. */
	frontmatter?: ZodRawShape;
	codeThemes?: { light: CodeTheme; dark: CodeTheme };
}

type ThemedCodeOptions = Extract<RehypeCodeOptions, { themes: unknown }>;

export type CodeTheme = NonNullable<ThemedCodeOptions["themes"][string]>;

export const KIT_DOCS_CONTENT_DIR = "content/docs";

export function docsContentDir(source: AppDocsSource): string {
	return source.contentDir ?? KIT_DOCS_CONTENT_DIR;
}

type JsxNodeLike = {
	type: string;
	name?: string | null;
	attributes?: { type: string; name?: string; value?: unknown }[];
	children?: unknown[];
};

function asJsx(node: { type: string }): JsxNodeLike | null {
	return node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement"
		? (node as JsxNodeLike)
		: null;
}

function asJsxLeaf(node: { type: string }): JsxNodeLike | null {
	const jsx = asJsx(node);
	return jsx && (!jsx.children || jsx.children.length === 0) ? jsx : null;
}

/**
 * Leaf `<Card>` components are indexed by `title` only: the fumadocs default
 * stringifies the whole tag, so results showed raw props.
 */
const SEARCH_STRINGIFY: NonNullable<
	Extract<StructureOptions["stringify"], object>
> = {
	filterElement(node) {
		const jsx = asJsx(node);
		if (!jsx) return true;
		if (asJsxLeaf(node)) return jsx.name === "Card" ? true : "children-only";
		switch (jsx.name) {
			case "File":
			case "TypeTable":
			case "Callout":
			case "Card":
				return true;
		}
		return "children-only";
	},
	stringify(node) {
		const card = asJsxLeaf(node);
		if (card?.name !== "Card") return undefined;
		const title = card.attributes?.find(
			(attribute) =>
				attribute.type === "mdxJsxAttribute" && attribute.name === "title",
		)?.value;
		return typeof title === "string" ? title : undefined;
	},
};

/** fumadocs merges `rehypeCodeOptions` over its defaults, so only the themes change. */
export function docsMdxOptions(source: AppDocsSource): {
	rehypeCodeOptions?: Pick<ThemedCodeOptions, "themes">;
	remarkStructureOptions: StructureOptions;
} {
	return {
		remarkStructureOptions: { stringify: SEARCH_STRINGIFY },
		...(source.codeThemes
			? { rehypeCodeOptions: { themes: { ...source.codeThemes } } }
			: {}),
	};
}
