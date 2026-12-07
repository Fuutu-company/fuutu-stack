import { db } from "../client";
import { isUniqueViolation } from "./transaction";

export const getCronJobRun = (jobKey: string) =>
	db.cronJobRun.findUnique({ where: { jobKey } });

/**
 * Claims a run slot atomically so concurrent triggers cannot run it twice: conditional update on the
 * observed `lastRunAt`, or a create where the unique `jobKey` decides. At-most-once: a crash forfeits the slot.
 */
export const claimCronJobRun = async (
	jobKey: string,
	expectedLastRunAt: Date | null,
	claimedAt: Date,
): Promise<boolean> => {
	if (expectedLastRunAt === null) {
		try {
			await db.cronJobRun.create({
				data: { jobKey, lastRunAt: claimedAt, lastStatus: "running" },
			});
			return true;
		} catch (err) {
			if (isUniqueViolation(err)) {
				return false;
			}
			throw err;
		}
	}
	const { count } = await db.cronJobRun.updateMany({
		where: { jobKey, lastRunAt: expectedLastRunAt },
		data: { lastRunAt: claimedAt, lastStatus: "running" },
	});
	return count === 1;
};

/** With `claimedAt`, a superseded finisher updates 0 rows instead of clobbering the newer run; without it, upserts. */
export const recordCronJobRun = async (
	jobKey: string,
	status: "success" | "error" | "skipped",
	runAt: Date,
	error?: string,
	claimedAt?: Date,
) => {
	const data = {
		lastRunAt: runAt,
		lastStatus: status,
		lastError: error ?? null,
	};
	if (claimedAt) {
		await db.cronJobRun.updateMany({
			where: { jobKey, lastRunAt: claimedAt },
			data,
		});
		return;
	}
	// Fail-open: a force-run write may overwrite another instance's in-flight record.
	await db.cronJobRun.upsert({
		where: { jobKey },
		create: { jobKey, ...data },
		update: data,
	});
};
