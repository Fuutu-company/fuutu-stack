import {
	defaultRateLimitStore,
	type RateLimitStore,
} from "@fuutu/utils/rate-limit";

export const SEARCH_QUERY_MAX_LENGTH = 200;
export const SEARCH_RATE_LIMIT = { maxRequests: 60, windowMs: 60 * 1000 };

type Handler = (request: Request) => Promise<Response>;

/** Right-most `X-Forwarded-For` entry, as in `@fuutu/api` `getClientIp` (which a public app must not import). */
function clientIp(headers: Headers, trustProxyHeaders: boolean) {
	if (!trustProxyHeaders) return null;
	const forwarded = headers
		.get("x-forwarded-for")
		?.split(",")
		.map((entry) => entry.trim())
		.filter(Boolean)
		.at(-1);
	return forwarded || headers.get("x-real-ip")?.trim() || null;
}

/** Without trusted proxy headers all clients share one bucket, so forged `X-Forwarded-For` values cannot mint fresh budgets. */
export function guardSearch(
	handler: Handler,
	options: { trustProxyHeaders: boolean; store?: RateLimitStore },
): Handler {
	const store = options.store ?? defaultRateLimitStore;
	return async (request) => {
		const query = new URL(request.url).searchParams.get("query") ?? "";
		if (query.length > SEARCH_QUERY_MAX_LENGTH) {
			return Response.json({ error: "query_too_long" }, { status: 400 });
		}
		const caller =
			clientIp(request.headers, options.trustProxyHeaders) ?? "anonymous";
		const { allowed, resetAt } = await store.check(
			`docsSearch:${caller}`,
			SEARCH_RATE_LIMIT,
		);
		if (!allowed) {
			const retryAfter = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
			return Response.json(
				{ error: "rate_limited" },
				{ status: 429, headers: { "retry-after": String(retryAfter) } },
			);
		}
		return handler(request);
	};
}
