import { describe, expect, it } from "vitest";
import {
	AUDIT_CATEGORIES,
	AUDIT_RESERVED_DETAIL_KEYS,
	allAuditEvents,
	auditTargetOf,
	canonicalAuditEventId,
	isKnownAuditEvent,
	KIT_AUDIT_EVENTS,
	resolveAuditEvent,
} from "../audit-catalog";
import { isSensitiveAuditKey, redactMetadata } from "../audit-redact";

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

	it("declares a typed details schema on every exact kit event", () => {
		// Prefix events (system.*) are kit-written only.
		const missing = KIT_AUDIT_EVENTS.filter(
			(event) => !event.id.endsWith("*") && !("details" in event),
		).map((event) => event.id);
		expect(missing).toEqual([]);
	});

	it("never declares a reserved or secret-looking detail field", () => {
		const bad = allAuditEvents().flatMap((event) =>
			[...Object.keys(event.details ?? {}), ...Object.keys(event.changes ?? {})]
				.filter(
					(key) =>
						(AUDIT_RESERVED_DETAIL_KEYS as readonly string[]).includes(key) ||
						isSensitiveAuditKey(key),
				)
				.map((key) => `${event.id}: ${key}`),
		);
		expect(bad).toEqual([]);
	});

	it("classifies the invitee's email (invitation label) as personal data", () => {
		for (const id of [
			"org.invitation.created",
			"org.invitation.canceled",
			"org.invitation.accepted",
			"org.invitation.rejected",
		]) {
			expect(auditTargetOf(resolveAuditEvent(id))).toEqual({
				type: "invitation",
				personal: true,
			});
		}
		expect(auditTargetOf(resolveAuditEvent("api_key.created"))).toEqual({
			type: "api_key",
			personal: false,
		});
	});

	it("stores before/after of role, plan and settings changes", () => {
		expect(
			Object.keys(resolveAuditEvent("org.member.role_changed").changes ?? {}),
		).toEqual(["role"]);
		expect(
			Object.keys(
				resolveAuditEvent("billing.subscription.updated").changes ?? {},
			),
		).toContain("planId");
		expect(
			Object.keys(resolveAuditEvent("org.updated").changes ?? {}),
		).toContain("name");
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

describe("admin.billing.* (manual billing change history)", () => {
	it("keeps the typed billing values of a manual plan or credit change", () => {
		const billing = {
			kind: "assign",
			planId: "pro",
			from: null,
			to: { planId: "pro", endsAt: "2027-01-01T00:00:00.000Z" },
		};
		const { metadata, dropped } = redactMetadata(
			{ details: { reason: "contract", billing } },
			resolveAuditEvent("admin.billing.plan_assign"),
			{ maxStringLength: 500, maxMetadataBytes: 8192 },
		);
		expect(dropped).toEqual([]);
		expect(metadata).toMatchObject({ reason: "contract", billing });
	});
});
