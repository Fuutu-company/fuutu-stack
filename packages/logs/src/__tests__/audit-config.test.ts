import { describe, expect, it } from "vitest";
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
	it("keeps a plan's finite days", () => {
		expect(orgAuditRetentionDays(90, retention)).toBe(90);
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

	it("uses orgFallbackDays for plans without audit logs", () => {
		expect(orgAuditRetentionDays(false, retention)).toBe(30);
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

	it("shows the retained window otherwise", () => {
		expect(orgAuditVisibleDays(30, retention)).toBe(30);
		expect(orgAuditVisibleDays("unlimited", retention)).toBe(730);
	});
});
