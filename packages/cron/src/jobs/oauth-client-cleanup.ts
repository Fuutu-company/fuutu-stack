import { deleteStaleUnownedOAuthClients } from "@fuutu/db";
import { createLogger } from "@fuutu/logs";
import { cronConfig } from "../config";
import type { CronJob, CronJobResult } from "../types";

const log = createLogger({ scope: "cron:oauth-client-cleanup" });

const STALE_AFTER_DAYS = 7;

/**
 * Dynamic MCP client registration is unauthenticated by design, so unowned,
 * untrusted clients without consent or token are removed after 7 days.
 */
export const oauthClientCleanupJob: CronJob = {
	name: "oauth-client-cleanup",
	schedule: "30 3 * * *",
	get enabled() {
		return cronConfig.jobs.oauthClientCleanup;
	},
	async run(): Promise<CronJobResult> {
		try {
			const cutoff = new Date(
				Date.now() - STALE_AFTER_DAYS * 24 * 60 * 60 * 1000,
			);
			const result = await deleteStaleUnownedOAuthClients(cutoff);
			if (result.count > 0) {
				log.info("deleted stale oauth clients", { count: result.count });
			}
			return { success: true, processed: result.count, errors: [] };
		} catch (err) {
			return {
				success: false,
				processed: 0,
				errors: [err instanceof Error ? err.message : String(err)],
			};
		}
	},
};
