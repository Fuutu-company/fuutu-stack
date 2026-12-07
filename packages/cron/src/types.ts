export interface CronJobResult {
	success: boolean;
	processed: number;
	errors: string[];
	/** Nothing to do (e.g. telemetry opted out); stored as `lastStatus: "skipped"`. */
	skipped?: boolean;
}

export interface CronJob {
	readonly name: string;
	/** 5-field cron expression; the inline runner honors it, `runJob` force-runs regardless. */
	readonly schedule: string;
	readonly enabled: boolean;
	run(): Promise<CronJobResult>;
}

/** Swap point for external schedulers (Trigger.dev, Inngest, …). */
export interface JobRunner {
	readonly id: string;
	run(name: string): Promise<CronJobResult>;
	runAll(): Promise<Record<string, CronJobResult>>;
	list(): CronJob[];
}

export type JobRunnerId = "inline" | "trigger-dev";
