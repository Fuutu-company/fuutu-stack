import { describe, expect, it } from "vitest";
import { auditPiiScrubFields } from "../audit-catalog";
import {
	auditConfig,
	orgAuditRetentionDays,
	orgAuditVisibleDays,
} from "../audit-config";

const retention = {
	systemDays: 365,
	userDays: 365,
	orgFallbackDays: 30,
	unlimitedCapDays: 730,
	shortDays: 30,
	piiDays: null,
};

describe("orgAuditRetentionDays", () => {
	it("never stores less than systemDays, whatever the plan shows", () => {
		expect(orgAuditRetentionDays(90, retention)).toBe(365);
		expect(orgAuditRetentionDays(400, retention)).toBe(400);
	});

	// Regression: a downgrade shrank storage and the cleanup deleted history; plans limit visibility only.
	it("keeps history on downgrade or past_due — storage is max(plan, systemDays)", () => {
		expect(orgAuditRetentionDays(30, retention)).toBe(365);
		expect(orgAuditRetentionDays(false, retention)).toBe(365);
		expect(orgAuditVisibleDays(30, retention)).toBe(30);
	});

	it("keeps forever when systemDays is null", () => {
		expect(
			orgAuditRetentionDays(30, { ...retention, systemDays: null }),
		).toBeNull();
	});

	it('caps "unlimited" at unlimitedCapDays', () => {
		expect(orgAuditRetentionDays("unlimited", retention)).toBe(730);
	});

	it('keeps "unlimited" forever only when the cap is null', () => {
		expect(
			orgAuditRetentionDays("unlimited", {
				...retention,
				unlimitedCapDays: null,
			}),
		).toBeNull();
	});

	it("uses orgFallbackDays for plans without audit logs when it is longer", () => {
		expect(
			orgAuditRetentionDays(false, { ...retention, orgFallbackDays: 500 }),
		).toBe(500);
	});

	it("defaults: unlimited capped at 730 days, system rows 365 days", () => {
		expect(orgAuditRetentionDays("unlimited")).toBe(730);
		expect(auditConfig.retention.systemDays).toBe(365);
	});
});

describe("orgAuditVisibleDays", () => {
	it("gates plans without audit logs", () => {
		expect(orgAuditVisibleDays(false, retention)).toBe(false);
	});

	it("shows the plan's window, not the storage window", () => {
		expect(orgAuditVisibleDays(30, retention)).toBe(30);
		expect(orgAuditVisibleDays("unlimited", retention)).toBe(730);
		expect(
			orgAuditVisibleDays("unlimited", {
				...retention,
				unlimitedCapDays: null,
			}),
		).toBeNull();
	});
});

describe("audit privacy defaults", () => {
	it("scrubs emails and identifier hashes, keeps account references", () => {
		const { metadataKeys, labelTargetTypes } = auditPiiScrubFields();
		expect(metadataKeys).toContain("identifierHash");
		expect(metadataKeys).not.toContain("targetUserId");
		expect(metadataKeys).not.toContain("impersonatedBy");
		// An invitation's label is the invitee's email.
		expect(labelTargetTypes).toContain("invitation");
		expect(labelTargetTypes).not.toContain("organization");
	});
});
