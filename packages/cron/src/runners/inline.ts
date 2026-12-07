import { claimCronJobRun, getCronJobRun, recordCronJobRun } from "@fuutu/db";
import { createLogger } from "@fuutu/logs";
import { allJobs } from "../jobs";
import { isJobDue, parseCronExpression } from "../schedule";
import type { CronJob, CronJobResult, JobRunner } from "../types";

const log = createLogger({ scope: "cron:inline" });

/** A hung job is reported as failed after this; its promise still settles in the background. */
const JOB_TIMEOUT_MS = 5 * 60_000;

/**
 * Runs jobs in-process (dev, single-instance self-hosting). `runAll()` runs due
 * jobs and claims each slot atomically, so overlapping triggers or instances
 * never run a slot twice; `run(name)` force-runs. An in-process guard blocks
 * overlaps the DB claim cannot see, until the job's promise settles.
 * Docs: jobs/schedule
 */
export class InlineJobRunner implements JobRunner {
	readonly id = "inline";

	private readonly inFlight = new Set<string>();

	constructor(private readonly jobs: CronJob[] = allJobs) {
		// `isJobDue` fails open on a bad schedule, so log it loudly once here.
		for (const job of jobs) {
			try {
				parseCronExpression(job.schedule);
			} catch (error) {
				log.error("invalid cron schedule — job will run on every trigger", {
					job: job.name,
					schedule: job.schedule,
					err: error,
				});
			}
		}
	}

	async run(name: string): Promise<CronJobResult> {
		const job = this.jobs.find((j) => j.name === name);
		if (!job) {
			return {
				success: false,
				processed: 0,
				errors: [`unknown job "${name}"`],
			};
		}
		if (this.inFlight.has(name)) {
			return {
				success: false,
				processed: 0,
				errors: [`job "${name}" is already running`],
			};
		}
		if (!job.enabled) {
			log.info("job is disabled — skipping force-run", { job: name });
			return {
				success: false,
				processed: 0,
				errors: [`job "${name}" is disabled`],
			};
		}
		return this.execute(job);
	}

	async runAll(): Promise<Record<string, CronJobResult>> {
		const results: Record<string, CronJobResult> = {};
		const now = new Date();
		for (const job of this.jobs) {
			if (!job.enabled) {
				results[job.name] = {
					success: true,
					processed: 0,
					errors: [],
					skipped: true,
				};
				continue;
			}
			if (this.inFlight.has(job.name)) {
				results[job.name] = {
					success: true,
					processed: 0,
					errors: [],
					skipped: true,
				};
				continue;
			}
			const lastRunAt = await this.getLastRunAt(job.name);
			if (!isJobDue(job.schedule, lastRunAt, now)) {
				results[job.name] = { success: true, processed: 0, errors: [] };
				continue;
			}
			const claimedAt = await this.claim(job.name, lastRunAt);
			if (claimedAt === null) {
				// Lost to a concurrent trigger, or the claim write failed (fail closed).
				results[job.name] = {
					success: true,
					processed: 0,
					errors: [],
					skipped: true,
				};
				continue;
			}
			// Another trigger may have started this job during the awaits above.
			if (this.inFlight.has(job.name)) {
				results[job.name] = {
					success: true,
					processed: 0,
					errors: [],
					skipped: true,
				};
				continue;
			}
			results[job.name] = await this.execute(job, claimedAt);
		}
		return results;
	}

	list(): CronJob[] {
		return this.jobs;
	}

	/**
	 * Unreadable run state (e.g. migration missing) fails open: `undefined`, so
	 * `claim` skips the lock. `null` = no row yet.
	 */
	private async getLastRunAt(jobKey: string): Promise<Date | null | undefined> {
		try {
			const run = await getCronJobRun(jobKey);
			return run?.lastRunAt ?? null;
		} catch (error) {
			log.warn("could not read run state", { job: jobKey, err: error });
			return undefined;
		}
	}

	/**
	 * Fails open on unreadable run state (nothing to claim against), closed when
	 * the claim write errors — on a degraded DB every instance would otherwise run
	 * every job. Returns the claim time, `undefined` (unclaimed) or `null` (skip).
	 */
	private async claim(
		jobKey: string,
		expectedLastRunAt: Date | null | undefined,
	): Promise<Date | null | undefined> {
		if (expectedLastRunAt === undefined) {
			return undefined;
		}
		try {
			const claimedAt = new Date();
			const won = await claimCronJobRun(jobKey, expectedLastRunAt, claimedAt);
			return won ? claimedAt : null;
		} catch (error) {
			log.warn("could not claim run slot — skipping", {
				job: jobKey,
				err: error,
			});
			return null;
		}
	}

	private async execute(
		job: CronJob,
		claimedAt?: Date,
	): Promise<CronJobResult> {
		this.inFlight.add(job.name);
		let result: CronJobResult;
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			const p = Promise.resolve().then(() => job.run());
			// The guard lifts when the job settles, not on timeout, so a zombie run still blocks overlaps.
			void p.finally(() => this.inFlight.delete(job.name)).catch(() => {});
			result = await Promise.race([
				p,
				new Promise<never>((_, reject) => {
					timer = setTimeout(
						() => reject(new Error(`timed out after ${JOB_TIMEOUT_MS}ms`)),
						JOB_TIMEOUT_MS,
					);
				}),
			]);
		} catch (error) {
			log.error("job threw", { job: job.name, err: error });
			result = {
				success: false,
				processed: 0,
				errors: [error instanceof Error ? error.message : String(error)],
			};
		} finally {
			clearTimeout(timer);
		}
		try {
			// `claimedAt` stops a stale finisher from overwriting a newer run's state.
			await recordCronJobRun(
				job.name,
				result.skipped ? "skipped" : result.success ? "success" : "error",
				new Date(),
				result.errors[0],
				claimedAt,
			);
		} catch (error) {
			// Best-effort: a missed write only means the job may run again.
			log.warn("could not record run state", { job: job.name, err: error });
		}
		return result;
	}
}
