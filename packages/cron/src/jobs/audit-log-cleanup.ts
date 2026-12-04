import {
	deleteAuditLogsBefore,
	listAuditLogOrganizationIdsBefore,
} from "@fuutu/db";
import { auditConfig, createLogger, orgAuditRetentionDays } from "@fuutu/logs";
import { LIMITS } from "@fuutu/payments/config";
import { cronConfig } from "../config";
import type { CronJob, CronJobResult } from "../types";

const log = createLogger({ scope: "cron:audit-log-cleanup" });

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

/**
 * Delete expired audit rows, per scope:
 * - rows without an organization (sign-ups, support actions, user events):
 *   `auditConfig.retention.systemDays`;
 * - organization rows: max(the org's plan window, `systemDays`) — the plan
 *   (`auditLogDays` of its entitlement, so custom resolvers apply) only
 *   limits what the org sees; a downgrade or past_due never deletes
 *   history earlier. `"unlimited"` is capped at `retention.unlimitedCapDays`,
 *   `false` uses `retention.orgFallbackDays`.
 *
 * `null` in a retention setting means "keep forever" for that scope. Only
 * organizations with rows older than the shortest possible window are
 * resolved (one GROUP BY), so idle orgs cost nothing. An org that cannot
 * be resolved is reported and skipped — its rows stay until the next run.
 */
export const auditLogCleanupJob: CronJob = {
	name: "audit-log-cleanup",
	schedule: "0 3 * * *",
	get enabled() {
		return cronConfig.jobs.auditLogCleanup;
	},
	async run(): Promise<CronJobResult> {
		const errors: string[] = [];
		let processed = 0;
		const { retention } = auditConfig;

		try {
			if (retention.systemDays !== null) {
				const result = await deleteAuditLogsBefore(
					daysAgo(retention.systemDays),
					{ organizationId: null },
				);
				processed += result.count;
			}

			const shortest = shortestOrgRetentionDays();
			const organizationIds =
				shortest === null
					? []
					: await listAuditLogOrganizationIdsBefore(daysAgo(shortest));

			// Loaded on use: the entitlement resolver pulls the billing stack,
			// which no other job (or the job registry's importers) needs.
			const payments =
				organizationIds.length > 0 ? await import("@fuutu/payments") : null;
			for (const organizationId of organizationIds) {
				if (!payments) break;
				try {
					const { limits } = await payments.getOrgEntitlement(organizationId);
					const days = orgAuditRetentionDays(limits.auditLogDays);
					if (days === null) continue;
					const result = await deleteAuditLogsBefore(daysAgo(days), {
						organizationId,
					});
					processed += result.count;
				} catch (err) {
					const message = err instanceof Error ? err.message : String(err);
					errors.push(`${organizationId}: ${message}`);
				}
			}
		} catch (err) {
			errors.push(err instanceof Error ? err.message : String(err));
		}

		if (errors.length > 0) {
			log.warn("audit-log cleanup finished with errors", {
				processed,
				errors: errors.length,
			});
		}
		return { success: errors.length === 0, processed, errors };
	},
};

/**
 * The shortest window any organization row can have across the plan
 * catalog (`LIMITS`) — rows younger than this are never deleted, so their
 * orgs need no entitlement lookup. `null` when every plan keeps forever.
 */
function shortestOrgRetentionDays(): number | null {
	const windows = Object.values(LIMITS)
		.map((limits) => orgAuditRetentionDays(limits.auditLogDays))
		.filter((days): days is number => days !== null);
	return windows.length > 0 ? Math.min(...windows) : null;
}
