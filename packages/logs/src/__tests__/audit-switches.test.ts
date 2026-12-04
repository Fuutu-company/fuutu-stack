import { describe, expect, it } from "vitest";
import {
	type AuditConfig,
	auditConfig,
	auditConfigWarnings,
	isAuditEventEnabled,
} from "../audit-config";

const withConfig = (patch: Partial<AuditConfig>): AuditConfig => ({
	...auditConfig,
	...patch,
});

describe("isAuditEventEnabled", () => {
	it("records every kit event by default", () => {
		expect(isAuditEventEnabled("org.member.removed")).toBe(true);
		expect(isAuditEventEnabled("admin.user.ban")).toBe(true);
		expect(isAuditEventEnabled("api.invoicing.create")).toBe(true);
	});

	it("keeps the noisy generic procedures out by default", () => {
		expect(isAuditEventEnabled("api.chat.send")).toBe(false);
		expect(isAuditEventEnabled("api.notifications.markRead")).toBe(false);
	});

	it("turns everything off with the master switch", () => {
		const cfg = withConfig({ enabled: false });
		expect(isAuditEventEnabled("admin.user.ban", cfg)).toBe(false);
	});

	it("turns a whole category off", () => {
		const cfg = withConfig({
			categories: { ...auditConfig.categories, billing: false },
		});
		expect(isAuditEventEnabled("billing.subscription.created", cfg)).toBe(
			false,
		);
		expect(isAuditEventEnabled("org.created", cfg)).toBe(true);
	});

	it("turns a single event off, and an exact id beats its category", () => {
		const cfg = withConfig({
			categories: { ...auditConfig.categories, members: false },
			events: { "org.member.role_changed": true, "org.created": false },
		});
		expect(isAuditEventEnabled("org.member.role_changed", cfg)).toBe(true);
		expect(isAuditEventEnabled("org.member.removed", cfg)).toBe(false);
		expect(isAuditEventEnabled("org.created", cfg)).toBe(false);
	});

	it("matches prefixes, the longest one wins", () => {
		const cfg = withConfig({
			events: { "api.*": false, "api.invoicing.*": true },
		});
		expect(isAuditEventEnabled("api.crm.create", cfg)).toBe(false);
		expect(isAuditEventEnabled("api.invoicing.create", cfg)).toBe(true);
	});
});

describe("auditConfigWarnings", () => {
	it("is quiet with the defaults", () => {
		expect(auditConfigWarnings()).toEqual([]);
	});

	it("warns when audit logging is off", () => {
		expect(auditConfigWarnings(withConfig({ enabled: false }))).toEqual([
			expect.stringContaining("enabled is false"),
		]);
	});

	it("warns when a required event is switched off", () => {
		const cfg = withConfig({
			categories: { ...auditConfig.categories, impersonation: false },
		});
		expect(auditConfigWarnings(cfg)).toEqual([
			expect.stringContaining("admin.user.impersonate_start"),
		]);
	});
});
