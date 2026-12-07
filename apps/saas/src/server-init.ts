/**
 * App-owned — the kit never changes this file's content after release;
 * fill it for your app.
 *
 * Runs once per Node.js server process at startup, after logging and
 * payments are set up. Register process-wide extensions here:
 *
 * ```ts
 * import { onPurchaseChanged, registerEntitlementResolver } from "@fuutu/payments";
 *
 * export async function registerApp(): Promise<void> {
 *   registerEntitlementResolver({ org: (orgId, defaults) => myEntitlement(orgId, defaults) });
 *   onPurchaseChanged(async (owner) => { await syncSeats(owner); });
 * }
 * ```
 *
 * Keep it fast and idempotent; a thrown error fails startup. Hot reload does
 * not re-run it. Scheduled jobs go in `packages/cron/src/app-jobs.ts`.
 */
export async function registerApp(): Promise<void> {}
