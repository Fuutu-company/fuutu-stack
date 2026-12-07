import type { AppMarketing } from "./lib/extensions";

/**
 * App-owned: the kit never changes this file. Marketing site extensions
 * (contract: `lib/extensions.ts`): compose `/` via `homeSections`, replace the
 * pricing cards via `PricingCards`. Server-only; navbar and footer links go in
 * `src/app-site-links.ts`.
 * Docs: concepts/extend-without-forking
 */
export const appMarketing: AppMarketing = {};
