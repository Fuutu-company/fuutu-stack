import { env } from "@fuutu/env/saas";
import { createLogger } from "@fuutu/logs";
import { defaultRateLimitStore } from "@fuutu/utils/rate-limit";
import { getClientIp } from "./client-ip";
import { apiConfig } from "./config";

export type PreAuthLimit = { maxRequests: number; windowMs: number };

export type PreAuthAttempt = {
	/** 429 to send when the client IP is over its failure budget; `null` to continue. */
	limited: Response | null;
	recordFailure(): Promise<void>;
	/** Runs the check; a `null` result or a thrown 401 counts as a failure. */
	verify<T>(check: () => Promise<T>): Promise<T>;
};

const log = createLogger({ scope: "api" });

// Global symbol: Next.js may load this module once per bundle. Logged on first use, not at import,
// so tests that partially mock `./config` keep working.
const WARNED = Symbol.for("fuutu.api.preAuthUntrustedWarned");
const scope = globalThis as typeof globalThis & { [WARNED]?: true };
function warnUntrustedOnce(): void {
	if (scope[WARNED] || env.NODE_ENV !== "production") return;
	scope[WARNED] = true;
	log.warn(
		"pre-auth throttling is off: client IPs are untrusted. Set TRUST_PROXY_HEADERS=1 behind a reverse proxy so failed API-key/token checks are throttled per IP.",
	);
}

/** 429 JSON response with `Retry-After`. */
export function rateLimitedResponse(resetAt: number): Response {
	const retryAfter = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
	return new Response(JSON.stringify({ error: "rate_limited" }), {
		status: 429,
		headers: {
			"content-type": "application/json",
			"retry-after": String(retryAfter),
		},
	});
}

const isUnauthorized = (error: unknown): boolean =>
	typeof error === "object" &&
	error !== null &&
	(error as { status?: unknown }).status === 401;

const unthrottled: PreAuthAttempt = {
	limited: null,
	recordFailure: async () => {},
	verify: (check) => check(),
};

/**
 * Bounds the DB lookups a flood of random credentials can cause, per client IP: only failed checks
 * count, and an IP over budget gets 429 for every credentialed request. Without a trusted client IP
 * nothing is throttled, since a shared bucket would let one caller lock out everyone.
 * Docs: api/rate-limiting
 */
export async function throttlePreAuth(
	headers: Headers,
	key: string,
	limit: PreAuthLimit = apiConfig.rateLimit.preAuth,
): Promise<PreAuthAttempt> {
	if (!apiConfig.rateLimit.enabled) return unthrottled;
	if (!apiConfig.rateLimit.trustProxyHeaders) {
		warnUntrustedOnce();
		return unthrottled;
	}
	const ip = getClientIp(headers, true);
	if (!ip) return unthrottled;

	// Custom stores without peek() can't count failures only.
	if (!defaultRateLimitStore.peek) return unthrottled;
	const bucket = `preauth:${key}:ip:${ip}`;
	const state = await defaultRateLimitStore.peek(bucket, limit);
	const recordFailure = async () => {
		await defaultRateLimitStore.check(bucket, limit);
	};
	return {
		limited: state.allowed ? null : rateLimitedResponse(state.resetAt),
		recordFailure,
		async verify(check) {
			try {
				const result = await check();
				if (result === null) await recordFailure();
				return result;
			} catch (error) {
				if (isUnauthorized(error)) await recordFailure();
				throw error;
			}
		},
	};
}
