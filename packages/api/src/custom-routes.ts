import type { Hono } from "hono";
import type { BlankSchema } from "hono/types";

/** The kit's Hono app (base path `/api`). */
export type ApiApp = Hono<
	{ Variables: { evlogWideEvent: boolean } },
	BlankSchema,
	"/api"
>;

/**
 * App-owned Hono routes (paths relative to `/api`); add yours here instead of editing `app.ts`.
 * Mounted before the session context: authenticate each route yourself (`requireApiKey` behind
 * `throttlePreAuth`), add your own rate limit, and prefix paths (e.g. `/v1/…`) so they never shadow a procedure.
 * Docs: api/standalone-api
 */
export function mountCustomRoutes(_app: ApiApp): void {}
