import type { AppSeedConfig, AppSeedContext } from "./seed-context";

/**
 * App-owned — the kit never changes this file's content after release;
 * fill it for your app.
 * Demo data for your own models, run after the kit seed. Keep it idempotent
 * (upsert by a unique key or count marked rows first). Docs: concepts/database
 */
export async function appSeed(_ctx: AppSeedContext): Promise<void> {}

/** `invoiceCurrency`: set to your `BILLING_CURRENCY`; `seed-currency-guard` fails until they match. */
export const appSeedConfig: AppSeedConfig = {};
