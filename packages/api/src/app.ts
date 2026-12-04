import { timingSafeEqual } from "node:crypto";
import { auth } from "@fuutu/auth";
import { withClientIp } from "@fuutu/auth/client-ip-header";
import {
	config,
	KIT_FINGERPRINT_HEADER_NAME,
	KIT_FINGERPRINT_HEADER_VALUE,
	KIT_NAME,
	KIT_VERSION,
} from "@fuutu/config";
import { APP_VERSION } from "@fuutu/config/app-version";
import { runAllJobs, runJob } from "@fuutu/cron";
import { env } from "@fuutu/env/saas";
import { checkLicense, getLicenseMode } from "@fuutu/license";
import { createLogger } from "@fuutu/logs";
import {
	type AuditRequestContext,
	runWithAuditContext,
} from "@fuutu/logs/server";
import { handlePaymentsWebhook } from "@fuutu/payments";
import { pingTelemetry } from "@fuutu/telemetry";
import { defaultRateLimitStore } from "@fuutu/utils/rate-limit";
import { Hono, type Context as HonoContext } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { bodyLimit } from "./body-limit";
import { getClientIp } from "./client-ip";
import { apiConfig } from "./config";
import { createContext } from "./context";
import { CORS_ALLOW_HEADERS } from "./cors";
import { mountCustomRoutes } from "./custom-routes";
import { errorInfo } from "./error-info";
import { handleMcpRequest } from "./mcp";
import { isOriginAllowed } from "./origin-guard";
import { type ApiDocsPath, serveApiDocs } from "./orpc/api-docs";
import { openApiHandler, rpcHandler } from "./orpc/handler";
import { rateLimitedResponse } from "./pre-auth-throttle";

const log = createLogger({ scope: "api" });

/** A provider event with expanded customer, product and transaction: a few KB. */
const PAYMENTS_WEBHOOK_MAX_BODY_BYTES = 256 * 1024;
/** A JSON-RPC message (or batch) with tool arguments. */
const MCP_MAX_BODY_BYTES = 1024 * 1024;

const payloadTooLarge = (c: HonoContext) =>
	c.json({ error: "payload_too_large" }, 413);

const docsHandler = async (c: HonoContext, path: ApiDocsPath) => {
	// Public and unauthenticated — limited per client IP (one shared bucket
	// without trusted proxy headers, see getClientIp).
	if (apiConfig.rateLimit.enabled) {
		const caller = getClientIp(c.req.raw.headers) ?? "anonymous";
		const { allowed, resetAt } = await defaultRateLimitStore.check(
			`apiDocs:${caller}`,
			apiConfig.rateLimit.endpoints.apiDocs,
		);
		if (!allowed) return rateLimitedResponse(resetAt);
	}
	return serveApiDocs(path);
};

// Boot-time license cache warm-up. Fire-and-forget so import time is
// not blocked on the network. `checkLicense()` is fail-soft (5 s timeout,
// always resolves to a `LicenseStatus`) and populates the in-memory
// cache that `getLicenseMode()` reads on hot paths. Without this call
// the kit reports `mode="oss"` even with a valid Enterprise key.
// See LICENSE.md §7.
void checkLicense();

// Boot-time telemetry ping. Fire-and-forget so import time is
// not blocked on the network. `pingTelemetry()` is fail-soft (5 s timeout,
// always resolves to a `PingResult`) and sends a non-blocking POST to the
// telemetry endpoint with kit identity and license fingerprint.
void pingTelemetry();

/** Which entry point an audit event came through. */
function auditSourceOf(path: string): AuditRequestContext["source"] {
	if (path.startsWith("/api/auth/")) return "auth";
	if (path.startsWith("/api/mcp")) return "mcp";
	if (path.startsWith("/api/webhooks/")) return "webhook";
	if (path.startsWith("/api/cron")) return "cron";
	return "api";
}

const base = new Hono<{
	Variables: { evlogWideEvent: boolean };
}>()
	.basePath("/api")
	.use("*", async (c, next) => {
		const start = performance.now();
		await next();
		// Requests that reach the oRPC dispatch below already emit an evlog
		// wide event (method/path/status/duration) — don't log them twice.
		// This stays the request log for terminal routes mounted before the
		// dispatch (/auth/**, /health, /version, /webhooks, /cron, /docs).
		if (c.get("evlogWideEvent")) {
			return;
		}
		const { method } = c.req;
		const path = c.req.path;
		const status = c.res.status;
		const duration = Math.round(performance.now() - start);
		log.info("request", { method, path, status, duration });
	})
	// Audit context for everything this request records: IP, user agent,
	// source and a request id (`@fuutu/logs/server`); the oRPC capture adds
	// the authenticated caller (orpc/middleware/audit.ts).
	.use("*", (c, next) =>
		runWithAuditContext(
			{
				ip: getClientIp(c.req.raw.headers),
				userAgent: c.req.header("user-agent") ?? null,
				source: auditSourceOf(c.req.path),
				requestId: crypto.randomUUID(),
			},
			next,
		),
	)
	// Surface the kit fingerprint on every API response so ops,
	// support and license-compliance tooling can verify the running kit
	// without parsing internal endpoints. Removing this header is a
	// license violation (LICENSE.md §7).
	.use("*", async (c, next) => {
		await next();
		c.res.headers.set(
			KIT_FINGERPRINT_HEADER_NAME,
			KIT_FINGERPRINT_HEADER_VALUE,
		);
	})
	.use(
		"*",
		cors({
			origin: env.CORS_ORIGIN,
			allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
			allowHeaders: CORS_ALLOW_HEADERS,
			credentials: env.CORS_CREDENTIALS,
		}),
	)
	// CSRF guard for mutating requests — defense in depth on top of
	// SameSite=Lax cookies. Browsers always send `Origin` on cross-site
	// posts; when present it must match this app (BETTER_AUTH_URL), or
	// CORS_ORIGIN with CORS_CREDENTIALS. Requests without an Origin (server-to-server webhooks,
	// cron triggers, API-key clients) carry no ambient cookies and pass.
	.use("*", async (c, next) => {
		const method = c.req.method;
		if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
			return next();
		}
		const origin = c.req.header("origin");
		if (!origin) {
			return next();
		}
		const allowed = isOriginAllowed(origin, {
			requestUrl: c.req.url,
			appUrl: env.BETTER_AUTH_URL,
			corsOrigin: env.CORS_CREDENTIALS ? env.CORS_ORIGIN : undefined,
		});
		if (!allowed) {
			return c.json({ error: "forbidden_origin" }, 403);
		}
		return next();
	})
	.on(
		["POST", "GET"],
		"/auth/**",
		bodyLimit({ maxSize: apiConfig.maxBodyBytes, onError: payloadTooLarge }),
		(c) =>
			auth.handler(withClientIp(c.req.raw, getClientIp(c.req.raw.headers))),
	)
	.get("/health", (c) => c.json({ status: "healthy" }))
	.get("/version", (c) =>
		c.json({
			name: KIT_NAME,
			version: KIT_VERSION,
			// License-mode reporting surface (LICENSE.md §6(5)) — reads the
			// cache warmed by the boot-time checkLicense(), never blocks.
			licenseMode: getLicenseMode(),
			app: { name: config.app.name, version: APP_VERSION },
		}),
	)
	// Mounted **before** createContext middleware: payment providers sign
	// the raw request body and verify via shared secret — there is no
	// session to gate on. Do not move this below the `.use("*", createContext)`
	// line or signature verification will break.
	// BYPASS: provider HMAC signature over raw body — mounted before contextMiddleware, do not move
	.all(
		"/webhooks/payments",
		bodyLimit({
			maxSize: PAYMENTS_WEBHOOK_MAX_BODY_BYTES,
			onError: payloadTooLarge,
		}),
		(c) => handlePaymentsWebhook(c.req.raw),
	)
	// MCP server — authenticates per request via org API key (src/mcp/),
	// so it is mounted before createContext like the other machine routes.
	.all(
		"/mcp",
		bodyLimit({ maxSize: MCP_MAX_BODY_BYTES, onError: payloadTooLarge }),
		(c) => (apiConfig.mcp.enabled ? handleMcpRequest(c.req.raw) : c.notFound()),
	)
	// Cron trigger — mounted before createContext: external schedulers
	// (Vercel Cron, cron-job.org, GitHub Actions) authenticate via
	// `Authorization: Bearer ${CRON_SECRET}`, not a session cookie.
	// When CRON_SECRET is unset the endpoint answers 501 so a missing
	// secret can never silently open an unauthenticated trigger.
	// BYPASS: shared-secret bearer auth — do not move below contextMiddleware
	.on(["GET", "POST"], "/cron", async (c) => {
		const secret = env.CRON_SECRET;
		if (!secret) {
			return c.json({ error: "cron_not_configured" }, 501);
		}
		const header = c.req.header("authorization") ?? "";
		const expected = `Bearer ${secret}`;
		const ok =
			header.length === expected.length &&
			timingSafeEqual(Buffer.from(header), Buffer.from(expected));
		if (!ok) {
			return c.json({ error: "unauthorized" }, 401);
		}
		// `?job=<name>` force-runs a single job regardless of its schedule;
		// without it all due jobs run.
		const jobName = c.req.query("job");
		if (jobName) {
			const result = await runJob(jobName);
			return c.json({ ok: result.success, result });
		}
		const results = await runAllJobs();
		return c.json({ ok: true, results });
	})
	// OpenAPI docs + spec: served before createContext so they render without a DB
	// connection. The Scalar UI and spec are public — procedure-level auth still
	// applies to actual API endpoints.
	.get("/docs", (c) => docsHandler(c, "/docs"))
	.get("/spec.json", (c) => docsHandler(c, "/spec.json"));

// App-owned routes (src/custom-routes.ts) — like the machine routes above,
// mounted before createContext; they authenticate themselves.
mountCustomRoutes(base);

export const app = base
	// oRPC decodes the body before any procedure middleware (auth, rate
	// limit) runs — cap it first.
	.use(
		"*",
		bodyLimit({ maxSize: apiConfig.maxBodyBytes, onError: payloadTooLarge }),
	)
	.use("*", async (c, next) => {
		const context = await createContext({ context: c });
		// Every request reaching this point goes through a withEvlog-wrapped
		// handler, which emits one wide event per handle() call (matched,
		// unmatched, and thrown). Flag it so the request-log middleware
		// above skips its duplicate line.
		c.set("evlogWideEvent", true);
		const isRpc = c.req.path.includes("/rpc/");
		const handler = isRpc ? rpcHandler : openApiHandler;
		const prefix = isRpc ? "/api/rpc" : "/api";

		const { matched, response } = await handler.handle(c.req.raw, {
			prefix,
			context,
		});

		if (matched) {
			return c.newResponse(response.body, response);
		}

		await next();
	})
	// Thrown exceptions (createContext, auth.handler, webhook/cron handlers)
	// bypass the `.use("*")` fingerprint middleware — the header is set on the
	// error response here too so emission point 1 covers every /api/* response.
	.onError((err, c) => {
		log.error("unhandled error", {
			err: errorInfo(err),
			method: c.req.method,
			path: c.req.path,
		});
		// Preserve Hono's HTTPException semantics (intended status codes)
		// instead of flattening everything to a generic 500.
		const res =
			err instanceof HTTPException
				? err.getResponse()
				: c.json({ error: "internal_error" }, 500);
		res.headers.set(KIT_FINGERPRINT_HEADER_NAME, KIT_FINGERPRINT_HEADER_VALUE);
		return res;
	});

export type App = typeof app;
