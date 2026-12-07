import { db } from "../client";

export const deleteSessionsExpiredBefore = (cutoff: Date) =>
	db.session.deleteMany({ where: { expiresAt: { lt: cutoff } } });

export const deleteExpiredVerifications = (now: Date) =>
	db.verification.deleteMany({ where: { expiresAt: { lt: now } } });

/** `cutoff` is compared to the last request (epoch ms). */
export const deleteRateLimitsBefore = (cutoff: Date) =>
	db.rateLimit.deleteMany({
		where: { lastRequest: { lt: BigInt(cutoff.getTime()) } },
	});
