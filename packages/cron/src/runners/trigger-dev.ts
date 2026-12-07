import { allJobs } from "../jobs";
import type { CronJob, CronJobResult, JobRunner } from "../types";

/** Skeleton. To activate, register each `CronJob` as a Trigger.dev task and replace the throws. */
export class TriggerDevJobRunner implements JobRunner {
	readonly id = "trigger-dev";

	async run(_name: string): Promise<CronJobResult> {
		throw new Error(
			"Trigger.dev runner not implemented. Set CRON_PROVIDER=inline to use the active runner.",
		);
	}

	async runAll(): Promise<Record<string, CronJobResult>> {
		throw new Error(
			"Trigger.dev runner not implemented. Set CRON_PROVIDER=inline to use the active runner.",
		);
	}

	list(): CronJob[] {
		return allJobs;
	}
}
