/**
 * Rate-limit store shared by API middleware and auth hooks. The memory store is
 * process-local; multi-node deployments need `redisRateLimitStore` filled in.
 * Docs: api/rate-limiting
 */

export type RateLimitCheckResult = {
	allowed: boolean;
	remaining: number;
	/** Epoch ms. */
	resetAt: number;
};

export type RateLimitStore = {
	check(
		key: string,
		limit: { maxRequests: number; windowMs: number },
	): Promise<RateLimitCheckResult>;
	/** State without counting, for budgets that count only some outcomes. Stores without it skip those budgets. */
	peek?(
		key: string,
		limit: { maxRequests: number; windowMs: number },
	): Promise<RateLimitCheckResult>;
};

type MemoryRecord = { count: number; resetAt: number };

/** Single-node store. Expired keys are swept above `sweepThreshold`, so key churn can't grow memory unbounded. */
export function createMemoryRateLimitStore(
	options: { sweepThreshold?: number } = {},
): Required<RateLimitStore> {
	const records = new Map<string, MemoryRecord>();
	const sweepThreshold = options.sweepThreshold ?? 10_000;

	return {
		async check(key, { maxRequests, windowMs }) {
			const now = Date.now();
			if (records.size > sweepThreshold) {
				for (const [k, record] of records) {
					if (record.resetAt <= now) records.delete(k);
				}
			}
			const existing = records.get(key);

			if (!existing || existing.resetAt <= now) {
				const resetAt = now + windowMs;
				records.set(key, { count: 1, resetAt });
				return { allowed: true, remaining: maxRequests - 1, resetAt };
			}

			if (existing.count >= maxRequests) {
				return { allowed: false, remaining: 0, resetAt: existing.resetAt };
			}

			existing.count += 1;
			return {
				allowed: true,
				remaining: maxRequests - existing.count,
				resetAt: existing.resetAt,
			};
		},
		async peek(key, { maxRequests, windowMs }) {
			const now = Date.now();
			const existing = records.get(key);
			if (!existing || existing.resetAt <= now) {
				return {
					allowed: true,
					remaining: maxRequests,
					resetAt: now + windowMs,
				};
			}
			const remaining = Math.max(0, maxRequests - existing.count);
			return { allowed: remaining > 0, remaining, resetAt: existing.resetAt };
		},
	};
}

/**
 * Placeholder: implement with atomic `INCR` + `PEXPIRE`. Throws eagerly so
 * production never runs un-rate-limited by accident.
 */
export function createRedisRateLimitStore(_config: {
	url: string;
}): Required<RateLimitStore> {
	const stub = async (): Promise<RateLimitCheckResult> => {
		throw new Error(
			"[@fuutu/utils/rate-limit] Redis driver is a v1 stub — implement createRedisRateLimitStore with a Redis INCR+PEXPIRE pipeline (check) and GET+PTTL (peek), or unset REDIS_URL to use the in-memory store.",
		);
	};
	return { check: stub, peek: stub };
}

/** One process-wide store so every middleware instance shares the budget. */
export const defaultRateLimitStore: RateLimitStore =
	createMemoryRateLimitStore();
