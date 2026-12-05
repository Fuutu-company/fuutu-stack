import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@fuutu/db", () => ({
	deleteAuditLogsBefore: vi.fn(),
	deleteExpiredAuditLogs: vi.fn(),
	clearAuditLogPiiBefore: vi.fn(),
	listAuditLogOrganizationIdsBefore: vi.fn(),
	listExistingOrganizationIds: vi.fn(),
}));

const planOf = vi.hoisted(
	() => new Map<string, number | false | "unlimited">(),
);
vi.mock("@fuutu/payments", () => ({
	getOrgEntitlement: vi.fn(async (organizationId: string) => {
		if (!planOf.has(organizationId)) throw new Error("resolver failed");
		return { limits: { auditLogDays: planOf.get(organizationId) } };
	}),
}));

const retention = vi.hoisted(() => ({
	systemDays: 365 as number | null,
	userDays: 180 as number | null,
	orgFallbackDays: 30 as number | null,
	unlimitedCapDays: 730 as number | null,
	shortDays: 30,
	piiDays: null as number | null,
}));
const auditRecord = vi.hoisted(() => vi.fn());
vi.mock("@fuutu/logs", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@fuutu/logs")>();
	return {
		...actual,
		audit: { ...actual.audit, record: auditRecord },
		auditConfig: { ...actual.auditConfig, retention },
		orgAuditRetentionDays: (limit: number | false | "unlimited") =>
			actual.orgAuditRetentionDays(limit, retention),
		createLogger: () => ({
			info: vi.fn(),
			warn: vi.fn(),
			error: vi.fn(),
			debug: vi.fn(),
		}),
	};
});

import {
	clearAuditLogPiiBefore,
	deleteAuditLogsBefore,
	deleteExpiredAuditLogs,
	listAuditLogOrganizationIdsBefore,
	listExistingOrganizationIds,
} from "@fuutu/db";
import { auditLogCleanupJob } from "../jobs/audit-log-cleanup";

const DAY = 24 * 60 * 60 * 1000;

type DeleteScope = Parameters<typeof deleteAuditLogsBefore>[1];
function cutoffWhere(match: (scope: DeleteScope) => boolean): Date | undefined {
	return vi
		.mocked(deleteAuditLogsBefore)
		.mock.calls.find(([, scope]) => match(scope))?.[0];
}
const cutoffFor = (organizationId: string | null) =>
	cutoffWhere(
		(scope) => scope?.organizationId === organizationId && !scope?.scopes,
	);

function expectDaysAgo(cutoff: Date | undefined, days: number) {
	if (!(cutoff instanceof Date)) throw new Error("expected a cutoff date");
	expect(Math.round((Date.now() - cutoff.getTime()) / DAY)).toBe(days);
}

beforeEach(() => {
	vi.mocked(deleteAuditLogsBefore).mockReset().mockResolvedValue({ count: 1 });
	vi.mocked(deleteExpiredAuditLogs).mockReset().mockResolvedValue({ count: 4 });
	vi.mocked(clearAuditLogPiiBefore).mockReset().mockResolvedValue({ count: 0 });
	vi.mocked(listAuditLogOrganizationIdsBefore)
		.mockReset()
		.mockResolvedValue([]);
	vi.mocked(listExistingOrganizationIds)
		.mockReset()
		.mockImplementation(
			async (ids) => new Set(ids.filter((id) => planOf.has(id))),
		);
	planOf.clear();
	retention.piiDays = null;
	auditRecord.mockReset().mockResolvedValue(undefined);
});

describe("auditLogCleanupJob", () => {
	it("deletes rows whose stored expiry has passed", async () => {
		const result = await auditLogCleanupJob.run();
		expect(deleteExpiredAuditLogs).toHaveBeenCalledTimes(1);
		expect(result.success).toBe(true);
	});

	it("records how many rows it deleted (system log)", async () => {
		const result = await auditLogCleanupJob.run();
		expect(auditRecord).toHaveBeenCalledWith("system.audit_log.cleaned", {
			source: "cron",
			metadata: { deleted: result.processed },
		});
	});

	it("records nothing when nothing was deleted", async () => {
		vi.mocked(deleteAuditLogsBefore).mockResolvedValue({ count: 0 });
		vi.mocked(deleteExpiredAuditLogs).mockResolvedValue({ count: 0 });
		await auditLogCleanupJob.run();
		expect(auditRecord).not.toHaveBeenCalled();
	});

	it("applies systemDays and userDays to rows without an organization and without expiry", async () => {
		await auditLogCleanupJob.run();
		const system = cutoffWhere(
			(scope) =>
				scope?.organizationId === null && !!scope?.scopes?.includes("system"),
		);
		const user = cutoffWhere(
			(scope) =>
				scope?.organizationId === null && !!scope?.scopes?.includes("user"),
		);
		expectDaysAgo(system, 365);
		expectDaysAgo(user, 180);
		// Rows from before the catalog (scope NULL) count as system rows.
		expect(
			vi
				.mocked(deleteAuditLogsBefore)
				.mock.calls.find(([, s]) => s?.scopes?.includes("system"))?.[1],
		).toEqual({
			organizationId: null,
			scopes: ["system", null],
			withoutExpiry: true,
		});
	});

	/**
	 * Regression: the job used the maximum retention across all plans and
	 * deleted nothing at all as soon as one plan (Enterprise) was
	 * "unlimited" — no org and no system row ever expired.
	 */
	it("still deletes other orgs' and system rows when a plan is unlimited", async () => {
		planOf.set("org-pro", 30);
		planOf.set("org-ent", "unlimited");
		vi.mocked(listAuditLogOrganizationIdsBefore).mockResolvedValue([
			"org-pro",
			"org-ent",
		]);
		const result = await auditLogCleanupJob.run();
		expect(result.success).toBe(true);
		// Storage never drops below systemDays; the plan only limits visibility.
		expectDaysAgo(cutoffFor("org-pro"), 365);
		// "unlimited" is capped at retention.unlimitedCapDays.
		expectDaysAgo(cutoffFor("org-ent"), 730);
	});

	/**
	 * Regression: after a downgrade to Pro (30 days) or while past_due
	 * (resolved to a plan without audit logs), the job deleted everything
	 * older than 30 days — the org lost its history for good.
	 */
	it("keeps a downgraded or past_due org's history for systemDays", async () => {
		planOf.set("org-downgraded", 30);
		planOf.set("org-past-due", false);
		vi.mocked(listAuditLogOrganizationIdsBefore).mockResolvedValue([
			"org-downgraded",
			"org-past-due",
		]);
		await auditLogCleanupJob.run();
		expectDaysAgo(cutoffFor("org-downgraded"), 365);
		expectDaysAgo(cutoffFor("org-past-due"), 365);
	});

	it("expires rows of deleted organizations after systemDays", async () => {
		vi.mocked(listAuditLogOrganizationIdsBefore).mockResolvedValue([
			"org-gone",
		]);
		const result = await auditLogCleanupJob.run();
		expect(result.success).toBe(true);
		expectDaysAgo(cutoffFor("org-gone"), 365);
	});

	it("keeps an org forever only when its window is null", async () => {
		retention.unlimitedCapDays = null;
		planOf.set("org-ent", "unlimited");
		vi.mocked(listAuditLogOrganizationIdsBefore).mockResolvedValue(["org-ent"]);
		await auditLogCleanupJob.run();
		expect(cutoffFor("org-ent")).toBeUndefined();
		retention.unlimitedCapDays = 730;
	});

	it("only looks at orgs whose rows are older than the shortest storage window", async () => {
		await auditLogCleanupJob.run();
		const cutoff = vi.mocked(listAuditLogOrganizationIdsBefore).mock
			.calls[0]?.[0];
		// The shortest possible storage window: systemDays (365).
		expectDaysAgo(cutoff, 365);
	});

	it("reports an org it cannot resolve and continues with the rest", async () => {
		planOf.set("org-ok", 30);
		vi.mocked(listExistingOrganizationIds).mockResolvedValue(
			new Set(["org-broken", "org-ok"]),
		);
		vi.mocked(listAuditLogOrganizationIdsBefore).mockResolvedValue([
			"org-broken",
			"org-ok",
		]);
		const result = await auditLogCleanupJob.run();
		expect(result.success).toBe(false);
		expect(result.errors).toEqual([expect.stringContaining("org-broken")]);
		expectDaysAgo(cutoffFor("org-ok"), 365);
	});

	it("scrubs IP, user agent and personal details after piiDays", async () => {
		retention.piiDays = 90;
		await auditLogCleanupJob.run();
		const [cutoff, fields] =
			vi.mocked(clearAuditLogPiiBefore).mock.calls[0] ?? [];
		expectDaysAgo(cutoff, 90);
		expect(fields?.metadataKeys).toContain("identifierHash");
		expect(fields?.labelTargetTypes).toContain("invitation");
	});

	it("leaves IP and user agent alone when piiDays is null", async () => {
		retention.piiDays = null;
		await auditLogCleanupJob.run();
		expect(clearAuditLogPiiBefore).not.toHaveBeenCalled();
	});

	it("returns failure when the delete fails", async () => {
		vi.mocked(deleteExpiredAuditLogs).mockRejectedValue(
			new Error("permission denied"),
		);
		const result = await auditLogCleanupJob.run();
		expect(result.success).toBe(false);
		expect(result.errors).toContain("permission denied");
	});
});
