import type { AppDocs } from "./lib/extensions";

/**
 * App-owned: the kit never changes this file. Docs app extensions (contract:
 * `lib/extensions.ts`) instead of editing `mdx-components.tsx` or the docs
 * layout. Redirects for moved pages go in `apps/docs/app-redirects.ts`.
 */
export const appDocs: AppDocs = {};
