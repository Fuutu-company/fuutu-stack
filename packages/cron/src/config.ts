import { env } from "@fuutu/env/saas";
import type { JobRunnerId } from "./types";

export interface CronConfig {
	runner: JobRunnerId;
	/** Unset = enabled. Custom jobs can use it too: `cronConfig.jobs["my-job"] ?? true`. */
	jobs: {
		webhookRetry: boolean;
		auditLogCleanup: boolean;
		subscriptionReminder: boolean;
		telemetryPing: boolean;
		oauthClientCleanup: boolean;
		authRetentionCleanup: boolean;
		seatReconcile: boolean;
		[customJob: string]: boolean | undefined;
	};
}

export const cronConfig: CronConfig = {
	get runner(): JobRunnerId {
		return env.CRON_PROVIDER ?? "inline";
	},
	jobs: {
		webhookRetry: true,
		auditLogCleanup: true,
		subscriptionReminder: true,
		telemetryPing: true,
		oauthClientCleanup: true,
		authRetentionCleanup: true,
		seatReconcile: true,
	},
};
