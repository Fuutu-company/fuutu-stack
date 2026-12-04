import { describe, expect, it } from "vitest";
import {
	AUDIT_CATEGORIES,
	allAuditEvents,
	canonicalAuditEventId,
	isKnownAuditEvent,
	KIT_AUDIT_EVENTS,
	resolveAuditEvent,
} from "../audit-catalog";

describe("audit catalog", () => {
	it("has unique ids", () => {
		const ids = allAuditEvents().map((event) => event.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	it("uses only known categories and dotted ids", () => {
		for (const event of KIT_AUDIT_EVENTS) {
			expect(AUDIT_CATEGORIES).toContain(event.category);
			expect(event.id).toMatch(/^[a-z_]+(\.[a-z_]+)*(\.\*|_\*)?$/);
		}
	});

	it("declares a metadata allowlist on every exact kit event that stores metadata", () => {
		// Prefix events (api.*, system.*) are kit-written only.
		const missing = KIT_AUDIT_EVENTS.filter(
			(event) =>
				!event.id.endsWith("*") &&
				"metadata" in event &&
				!Array.isArray(event.metadata),
		);
		expect(missing).toEqual([]);
	});

	it("resolves exact ids before prefixes, and the longest prefix first", () => {
		expect(resolveAuditEvent("org.member.removed").id).toBe(
			"org.member.removed",
		);
		expect(resolveAuditEvent("admin.user.impersonate_start").category).toBe(
			"impersonation",
		);
		expect(resolveAuditEvent("admin.user.ban").category).toBe("admin");
		expect(resolveAuditEvent("api.invoicing.create").category).toBe("api");
	});

	it("records unknown ids under custom", () => {
		expect(resolveAuditEvent("invoice.sent").category).toBe("custom");
		expect(isKnownAuditEvent("invoice.sent")).toBe(false);
		expect(isKnownAuditEvent("api.x.y")).toBe(true);
	});

	it("rewrites legacy ids to their catalog id", () => {
		expect(canonicalAuditEventId("auth.session_created")).toBe(
			"auth.session.created",
		);
		expect(canonicalAuditEventId("auth.api_keys_revoked")).toBe(
			"api_key.revoked_by_recovery",
		);
		expect(canonicalAuditEventId("org.member.removed")).toBe(
			"org.member.removed",
		);
	});

	it("marks support actions and impersonation as required", () => {
		expect(resolveAuditEvent("admin.user.delete").required).toBe(true);
		expect(resolveAuditEvent("admin.user.impersonate_stop").required).toBe(
			true,
		);
	});
});
