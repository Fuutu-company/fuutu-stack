import {
	clearAuditLogPiiBefore,
	deleteAuditLogsBefore,
	deleteExpiredAuditLogs,
	listAuditLogOrganizationIdsBefore,
	listExistingOrganizationIds,
} from "@fuutu/db";
import {
	audit,
	auditConfig,
	auditPiiScrubFields,
	createLogger,
	orgAuditRetentionDays,
} from "@fuutu/logs";
import { LIMITS } from "@fuutu/payments/config";
import { cronConfig } from "../config";
import type { CronJob, CronJobResult } from "../types";

const log = createLogger({ scope: "cron:audit-log-cleanup" });

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

/**
 * Deletes expired audit rows per `auditConfig.retention` (`null` = keep
 * forever). Org rows keep max(plan window, `systemDays`), so a downgrade never
 * deletes history early. Docs: observability/logging/audit-config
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
			processed += (await deleteExpiredAuditLogs()).count;

			if (retention.systemDays !== null) {
				const result = await deleteAuditLogsBefore(
					daysAgo(retention.systemDays),
					{
						organizationId: null,
						scopes: ["system", null],
						withoutExpiry: true,
					},
				);
				processed += result.count;
			}
			if (retention.userDays !== null) {
				const result = await deleteAuditLogsBefore(
					daysAgo(retention.userDays),
					{
						organizationId: null,
						scopes: ["user"],
						withoutExpiry: true,
					},
				);
				processed += result.count;
			}

			processed += await deleteOrganizationRows(errors);

			if (retention.piiDays !== null) {
				await clearAuditLogPiiBefore(
					daysAgo(retention.piiDays),
					auditPiiScrubFields(),
				);
			}
		} catch (err) {
			errors.push(err instanceof Error ? err.message : String(err));
		}

		// Deleting audit rows is itself on the record.
		if (processed > 0) {
			await audit
				.record("system.audit_log.cleaned", {
					source: "cron",
					metadata: { deleted: processed },
				})
				.catch(() => {});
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

async function deleteOrganizationRows(errors: string[]): Promise<number> {
	const shortest = shortestOrgRetentionDays();
	if (shortest === null) return 0;
	const organizationIds = await listAuditLogOrganizationIdsBefore(
		daysAgo(shortest),
	);
	if (organizationIds.length === 0) return 0;

	const existing = await listExistingOrganizationIds(organizationIds);
	// Lazy: the entitlement resolver pulls the billing stack no other job needs.
	const { getOrgEntitlement } = await import("@fuutu/payments");
	let processed = 0;
	for (const organizationId of organizationIds) {
		try {
			const days = existing.has(organizationId)
				? orgAuditRetentionDays(
						(await getOrgEntitlement(organizationId)).limits.auditLogDays,
					)
				: auditConfig.retention.systemDays;
			if (days === null) continue;
			const result = await deleteAuditLogsBefore(daysAgo(days), {
				organizationId,
				withoutExpiry: true,
			});
			processed += result.count;
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			errors.push(`${organizationId}: ${message}`);
		}
	}
	return processed;
}

/** Rows younger than this need no entitlement lookup; null when every plan keeps forever. */
function shortestOrgRetentionDays(): number | null {
	const windows = [
		...Object.values(LIMITS).map((limits) =>
			orgAuditRetentionDays(limits.auditLogDays),
		),
		auditConfig.retention.systemDays,
	].filter((days): days is number => days !== null);
	return windows.length > 0 ? Math.min(...windows) : null;
}
