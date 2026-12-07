import type { AppDocsSource } from "./src/lib/docs-source-config";

/**
 * App-owned: the kit never changes this file. Config-time docs extensions
 * (contract: `src/lib/docs-source-config.ts`), bundled by fumadocs-mdx: import
 * only `zod` and plain TypeScript, no React or `@/` paths.
 */
export const appDocsSource = {
	frontmatter: {},
} satisfies AppDocsSource;
