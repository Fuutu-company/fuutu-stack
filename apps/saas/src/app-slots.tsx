import type { AppSlots } from "./modules/app/slots";

/**
 * App-owned — the kit never changes this file's content after release;
 * fill it for your app.
 *
 * Components the kit renders at fixed places in its SaaS pages (contract:
 * `modules/app/slots.ts`). Slots receive routing data only — load your own
 * data with org-scoped queries and re-check access there.
 *
 * ```tsx
 * export const appSlots: AppSlots = {
 *   dashboard: ({ orgSlug }) => <UsageCard orgSlug={orgSlug} />,
 * };
 * ```
 */
export const appSlots: AppSlots = {};
