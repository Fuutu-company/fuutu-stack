import { env } from "@fuutu/env/saas";
import {
	createRedisRateLimitStore,
	defaultRateLimitStore,
	type RateLimitStore,
} from "@fuutu/utils/rate-limit";
import { ORPCError } from "@orpc/server";
import { getClientIp } from "../../client-ip";
import { apiConfig } from "../../config";
import type { Context } from "../../context";
import { markPolicy } from "../policy-markers";

type RateLimitEndpoint = keyof typeof apiConfig.rateLimit.endpoints;

// Fail at boot: the Redis driver is a stub whose check() throws, so every endpoint would 500 under traffic.
if (env.REDIS_URL) {
	throw new Error(
		"[@fuutu/api] Redis rate-limit driver is a v1 stub — implement createRedisRateLimitStore or unset REDIS_URL.",
	);
}
const configuredStore: RateLimitStore = env.REDIS_URL
	? createRedisRateLimitStore({ url: env.REDIS_URL })
	: defaultRateLimitStore;

type RateLimitOptions = {
	endpoint?: RateLimitEndpoint;
	maxRequests?: number;
	windowMs?: number;
	keyGenerator?: (context: Context) => string;
	/** Override the store (memory default), e.g. Redis for multi-node deployments. */
	store?: RateLimitStore;
};

// biome-ignore lint/suspicious/noExplicitAny: oRPC's MiddlewareResult is a deeply-generic intersection; over-typing `next` here breaks procedure inference at every call site.
type OrpcNext = (...args: any[]) => any;

/** Rate limit per endpoint (`apiConfig.rateLimit.endpoints`) and caller. Docs: api/rate-limiting */
export function createRateLimitMiddleware(options: RateLimitOptions = {}) {
	const rateLimit = async ({
		context,
		next,
	}: {
		context: Context;
		next: OrpcNext;
	}) => {
		if (!apiConfig.rateLimit.enabled) {
			return next();
		}

		let maxRequests: number;
		let windowMs: number;

		if (options.endpoint && apiConfig.rateLimit.endpoints[options.endpoint]) {
			const endpointConfig = apiConfig.rateLimit.endpoints[options.endpoint];
			maxRequests = options.maxRequests ?? endpointConfig.maxRequests;
			windowMs = options.windowMs ?? endpointConfig.windowMs;
		} else {
			maxRequests =
				options.maxRequests ?? apiConfig.rateLimit.defaults.maxRequests;
			windowMs = options.windowMs ?? apiConfig.rateLimit.defaults.windowMs;
		}

		// Anonymous callers key on the client IP behind a trusted proxy, else one shared bucket.
		const caller = options.keyGenerator
			? options.keyGenerator(context)
			: (context.session?.user?.id ??
				getClientIp(context.headers) ??
				"anonymous");
		// Per endpoint, so a busy endpoint can't exhaust the user's other limits.
		const key = `${options.endpoint ?? "default"}:${caller}`;

		const store = options.store ?? configuredStore;
		const result = await store.check(key, { maxRequests, windowMs });

		if (!result.allowed) {
			const resetInSeconds = Math.max(
				1,
				Math.ceil((result.resetAt - Date.now()) / 1000),
			);
			throw new ORPCError("TOO_MANY_REQUESTS", {
				message: `Rate limit exceeded. Try again in ${resetInSeconds} seconds.`,
			});
		}

		return next();
	};
	return markPolicy(rateLimit, { rateLimit: true });
}
