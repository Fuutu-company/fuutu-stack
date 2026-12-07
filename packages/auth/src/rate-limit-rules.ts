/** A Better Auth `rateLimit.customRules` entry: `false` = not limited. */
type RateLimitRule = (
	request: Request,
	current: { window: number; max: number },
) => { window: number; max: number } | false;

// Better Auth resets a count only after a full idle window, so polled reads exhausted the global budget.
const RATE_LIMIT_FREE_READS = ["/get-session", "/organization/list"] as const;

// Returns members and invitations, so not exempt: a burst limit still lets polling through.
const ORGANIZATION_READ_PATH = "/organization/get-full-organization";
const ORGANIZATION_READ_LIMIT = { window: 2, max: 30 } as const;

/** GETs on the free reads are not counted; other methods keep the current limit. */
export function readOnlyRateLimitRules(): Record<string, RateLimitRule> {
	const freeRead: RateLimitRule = (request, current) =>
		request.method === "GET" ? false : current;
	const organizationRead: RateLimitRule = (request, current) =>
		request.method === "GET" ? { ...ORGANIZATION_READ_LIMIT } : current;
	return {
		...Object.fromEntries(
			RATE_LIMIT_FREE_READS.map((path) => [path, freeRead]),
		),
		[ORGANIZATION_READ_PATH]: organizationRead,
	};
}
