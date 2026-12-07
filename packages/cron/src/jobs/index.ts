import { createLogger } from "@fuutu/logs";
import { appJobs } from "../app-jobs";
import { parseCronExpression } from "../schedule";
import type { CronJob } from "../types";
import { auditLogCleanupJob } from "./audit-log-cleanup";
import { authRetentionCleanupJob } from "./auth-retention-cleanup";
import { oauthClientCleanupJob } from "./oauth-client-cleanup";
import { seatReconcileJob } from "./seat-reconcile";
import { subscriptionReminderJob } from "./subscription-reminder";
import { telemetryPingJob } from "./telemetry-ping";
import { webhookRetryJob } from "./webhook-retry";

export { auditLogCleanupJob } from "./audit-log-cleanup";
export { authRetentionCleanupJob } from "./auth-retention-cleanup";
export { oauthClientCleanupJob } from "./oauth-client-cleanup";
export { seatReconcileJob } from "./seat-reconcile";
export { subscriptionReminderJob } from "./subscription-reminder";
export { telemetryPingJob } from "./telemetry-ping";
export { webhookRetryJob } from "./webhook-retry";

const log = createLogger({ scope: "cron" });

const BUILT_IN_JOBS: readonly CronJob[] = [
	webhookRetryJob,
	auditLogCleanupJob,
	subscriptionReminderJob,
	telemetryPingJob,
	oauthClientCleanupJob,
	authRetentionCleanupJob,
	seatReconcileJob,
];

// On `globalThis`: Next.js may load this module once per bundle, and every
// bundle's runner must see the same registrations. Seeded once.
const REGISTRY_KEY = Symbol.for("fuutu.cron.jobs");

const scope = globalThis as typeof globalThis & {
	[REGISTRY_KEY]?: CronJob[];
};
const seeded = scope[REGISTRY_KEY] !== undefined;
scope[REGISTRY_KEY] ??= [...BUILT_IN_JOBS];

export const allJobs: CronJob[] = scope[REGISTRY_KEY];

/**
 * Register a job before the first run (e.g. in `instrumentation.ts`). Same name
 * replaces the previous entry (warned). An invalid schedule logs an error and
 * runs on every trigger.
 */
export function registerJob(job: CronJob): void {
	try {
		parseCronExpression(job.schedule);
	} catch (error) {
		log.error("invalid cron schedule — job will run on every trigger", {
			job: job.name,
			schedule: job.schedule,
			err: error,
		});
	}
	const existing = allJobs.findIndex((j) => j.name === job.name);
	if (existing >= 0) {
		log.warn("registerJob replacing existing job", { job: job.name });
		allJobs[existing] = job;
		return;
	}
	allJobs.push(job);
}

if (!seeded) for (const job of appJobs) registerJob(job);
