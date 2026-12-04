import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@fuutu/logs", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@fuutu/logs")>();
	return {
		...actual,
		createLogger: () => ({
			info: vi.fn(),
			warn: vi.fn(),
			error: vi.fn(),
			debug: vi.fn(),
		}),
	};
});

vi.mock("@fuutu/db", () => ({
	deleteAuditLogsBefore: vi.fn(),
	listAuditLogOrganizationIdsBefore: vi.fn(),
}));

const planOf = vi.hoisted(
	() => new Map<string, number | false | "unlimited">(),
);
vi.mock("@fuutu/payments", () => ({
	getOrgEntitlement: vi.fn(async (organizationId: string) => {
		if (!planOf.has(organizationId)) throw new Error("org gone");
		return { limits: { auditLogDays: planOf.get(organizationId) } };
	}),
}));

import {
	deleteAuditLogsBefore,
	listAuditLogOrganizationIdsBefore,
} from "@fuutu/db";
import { auditLogCleanupJob } from "../jobs/audit-log-cleanup";

const DAY = 24 * 60 * 60 * 1000;

function cutoffFor(organizationId: string | null): Date | undefined {
	const call = vi
		.mocked(deleteAuditLogsBefore)
		.mock.calls.find(([, scope]) => scope?.organizationId === organizationId);
	return call?.[0];
}

function expectDaysAgo(cutoff: Date | undefined, days: number) {
	if (!(cutoff instanceof Date)) throw new Error("expected a cutoff date");
	expect(Math.round((Date.now() - cutoff.getTime()) / DAY)).toBe(days);
}

beforeEach(() => {
	vi.mocked(deleteAuditLogsBefore).mockReset();
	vi.mocked(deleteAuditLogsBefore).mockResolvedValue({ count: 1 });
	vi.mocked(listAuditLogOrganizationIdsBefore).mockReset();
	planOf.clear();
});

describe("auditLogCleanupJob", () => {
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
		expectDaysAgo(cutoffFor(null), 365);
		// Storage never drops below systemDays; the plan only limits visibility.
		expectDaysAgo(cutoffFor("org-pro"), 365);
		// "unlimited" is capped at 730 days (auditConfig.retention.unlimitedCapDays).
		expectDaysAgo(cutoffFor("org-ent"), 730);
		expect(result.processed).toBe(3);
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

	it("only looks at orgs whose rows are older than the shortest retention", async () => {
		planOf.set("org-pro", 30);
		vi.mocked(listAuditLogOrganizationIdsBefore).mockResolvedValue([]);
		await auditLogCleanupJob.run();
		const cutoff = vi.mocked(listAuditLogOrganizationIdsBefore).mock
			.calls[0]?.[0];
		// The shortest possible storage window: systemDays (365).
		expectDaysAgo(cutoff, 365);
	});

	it("reports an org it cannot resolve and continues with the rest", async () => {
		planOf.set("org-ok", 30);
		vi.mocked(listAuditLogOrganizationIdsBefore).mockResolvedValue([
			"org-missing",
			"org-ok",
		]);
		const result = await auditLogCleanupJob.run();
		expect(result.success).toBe(false);
		expect(result.errors).toEqual([expect.stringContaining("org-missing")]);
		expectDaysAgo(cutoffFor("org-ok"), 365);
	});

	it("returns failure when the delete fails", async () => {
		vi.mocked(listAuditLogOrganizationIdsBefore).mockResolvedValue([]);
		vi.mocked(deleteAuditLogsBefore).mockRejectedValue(
			new Error("permission denied"),
		);
		const result = await auditLogCleanupJob.run();
		expect(result.success).toBe(false);
		expect(result.errors).toContain("permission denied");
	});
});
