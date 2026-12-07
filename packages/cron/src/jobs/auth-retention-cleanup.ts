import {
	deleteExpiredVerifications,
	deleteRateLimitsBefore,
	deleteSessionsExpiredBefore,
} from "@fuutu/db";
import { createLogger } from "@fuutu/logs";
import { cronConfig } from "../config";
import type { CronJob, CronJobResult } from "../types";

const log = createLogger({ scope: "cron:auth-retention-cleanup" });

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const SESSION_GRACE_DAYS = 7;
/** Hours; rate-limit windows are seconds. */
const RATE_LIMIT_MAX_AGE_HOURS = 24;

/**
 * Better Auth never deletes these: expired sessions (IP, user agent),
 * expired verification tokens and IP-keyed rate-limit counters.
 */
export const authRetentionCleanupJob: CronJob = {
	name: "auth-retention-cleanup",
	schedule: "45 3 * * *",
	get enabled() {
		return cronConfig.jobs.authRetentionCleanup;
	},
	async run(): Promise<CronJobResult> {
		try {
			const now = Date.now();
			const sessions = await deleteSessionsExpiredBefore(
				new Date(now - SESSION_GRACE_DAYS * DAY_MS),
			);
			const verifications = await deleteExpiredVerifications(new Date(now));
			const rateLimits = await deleteRateLimitsBefore(
				new Date(now - RATE_LIMIT_MAX_AGE_HOURS * HOUR_MS),
			);
			const processed = sessions.count + verifications.count + rateLimits.count;
			if (processed > 0) {
				log.info("deleted expired auth data", {
					sessions: sessions.count,
					verifications: verifications.count,
					rateLimits: rateLimits.count,
				});
			}
			return { success: true, processed, errors: [] };
		} catch (err) {
			return {
				success: false,
				processed: 0,
				errors: [err instanceof Error ? err.message : String(err)],
			};
		}
	},
};
