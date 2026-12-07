import { audit } from "@fuutu/logs";
import { cronConfig } from "./config";
import { InlineJobRunner } from "./runners/inline";
import { TriggerDevJobRunner } from "./runners/trigger-dev";
import type { CronJobResult, JobRunner } from "./types";

let inlineRunner: InlineJobRunner | undefined;
let triggerDevRunner: TriggerDevJobRunner | undefined;

/** Lazily created singleton; the Trigger.dev runner is a skeleton that throws. */
export function resolveJobRunner(): JobRunner {
	switch (cronConfig.runner) {
		case "inline":
			inlineRunner ??= new InlineJobRunner();
			return inlineRunner;
		case "trigger-dev":
			triggerDevRunner ??= new TriggerDevJobRunner();
			return triggerDevRunner;
		default:
			// Runtime guard against out-of-union values (casts).
			throw new Error(`Unknown cron runner: ${cronConfig.runner}`);
	}
}

export async function runJob(name: string): Promise<CronJobResult> {
	const result = await resolveJobRunner().run(name);
	await auditJobResult(name, result);
	return result;
}

export async function runAllJobs(): Promise<Record<string, CronJobResult>> {
	const results = await resolveJobRunner().runAll();
	for (const [name, result] of Object.entries(results)) {
		await auditJobResult(name, result);
	}
	return results;
}

/** Error count only; the messages stay in the server log. */
async function auditJobResult(
	name: string,
	result: CronJobResult,
): Promise<void> {
	if (result.success) return;
	await audit
		.record("system.job.failed", {
			outcome: "failure",
			source: "cron",
			metadata: { job: name, errors: result.errors.length },
		})
		.catch(() => {
			// Audit must never fail a job run.
		});
}

export function listJobs() {
	return resolveJobRunner().list();
}
