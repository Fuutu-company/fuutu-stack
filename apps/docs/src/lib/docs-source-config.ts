import type {
	RehypeCodeOptions,
	StructureOptions,
} from "fumadocs-core/mdx-plugins";
import type { ZodRawShape } from "zod";

/**
 * Config-time docs extensions — filled in `apps/docs/app-docs-source.ts`
 * and read by `source.config.ts` (fumadocs-mdx bundles that file at build
 * time, so it stays free of React / app imports). Every field is optional.
 */
export interface AppDocsSource {
	/**
	 * Content folder, relative to `apps/docs` (default `content/docs`).
	 * Holds `<locale>/…` page trees like the kit folder.
	 */
	contentDir?: string;
	/**
	 * Extra frontmatter fields (a Zod object shape), merged into the kit
	 * schema — same name overrides a kit field. Typed on `page.data`.
	 */
	frontmatter?: ZodRawShape;
	/**
	 * Shiki themes of code blocks, by color scheme (bundled theme names
	 * such as `"vitesse-light"`, or theme objects). Unset: the fumadocs
	 * defaults (`github-light` / `github-dark`).
	 */
	codeThemes?: { light: CodeTheme; dark: CodeTheme };
}

/** The multi-theme (`themes`) variant of the fumadocs rehype-code options. */
type ThemedCodeOptions = Extract<RehypeCodeOptions, { themes: unknown }>;

/** A Shiki theme as `rehypeCodeOptions.themes` takes it. */
export type CodeTheme = NonNullable<ThemedCodeOptions["themes"][string]>;

export const KIT_DOCS_CONTENT_DIR = "content/docs";

export function docsContentDir(source: AppDocsSource): string {
	return source.contentDir ?? KIT_DOCS_CONTENT_DIR;
}

/** The parts of an MDX JSX node the search index reads. */
type JsxNodeLike = {
	type: string;
	name?: string | null;
	attributes?: { type: string; name?: string; value?: unknown }[];
	children?: unknown[];
};

/** The node as a JSX element, or `null` for any other node type. */
function asJsx(node: { type: string }): JsxNodeLike | null {
	return node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement"
		? (node as JsxNodeLike)
		: null;
}

/** A JSX element without children (`<Card … />`), else `null`. */
function asJsxLeaf(node: { type: string }): JsxNodeLike | null {
	const jsx = asJsx(node);
	return jsx && (!jsx.children || jsx.children.length === 0) ? jsx : null;
}

/**
 * How the docs search index reads MDX components. A component without
 * children (`<Card title="…" href="…" icon="…" />`) is indexed by its
 * `title` only — fumadocs' default stringifies the whole tag, so the search
 * results showed raw props (`href`, `icon`). Other leaf components add no
 * text; a component with children keeps the default (its children are the text).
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

/**
 * fumadocs-mdx `mdxOptions` from the app source config: the kit's search
 * index reading (`remarkStructureOptions`) and, when the app sets code
 * themes, `rehypeCodeOptions`. fumadocs merges `rehypeCodeOptions` over its
 * defaults, so only the themes change.
 */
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
