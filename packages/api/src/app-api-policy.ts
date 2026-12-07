import type { ProcedurePolicyExceptions, RoutePolicy } from "./api-policy";

/**
 * App-owned — the kit never changes this file's content after release;
 * fill it for your app.
 * Your API's security policy, merged with the kit's (`./api-policy.ts`) and checked by
 * the router-policy and route-registry tests. Add sensitive prefixes (money, credentials, org structure)
 * and one entry per route in `custom-routes.ts`. Docs: api/protect-procedures
 */

/** Procedure path prefixes whose mutations are session-only and deny impersonation. */
export const appSensitiveProcedurePrefixes: readonly string[] = [];

/** Procedure path → guards it deliberately lacks, each with its reason. */
export const appProcedurePolicyExceptions: ProcedurePolicyExceptions = {};

/** One entry per route mounted in `custom-routes.ts`. */
export const appRoutePolicies: readonly RoutePolicy[] = [];

/** Back-office prefixes: every procedure under them, reads too, is a `systemAdminProcedure`. */
export const appSystemAdminProcedurePrefixes: readonly string[] = [];
