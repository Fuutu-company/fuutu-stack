import { afterEach, describe, expect, it, vi } from "vitest";
import {
	applyIdentityMode,
	auditHashSecretProblem,
	hashAuditIdentifier,
	redactMetadata,
} from "../audit-redact";

const limits = { maxStringLength: 10, maxMetadataBytes: 200 };

describe("redactMetadata", () => {
	it("keeps only the event's allowed keys", () => {
		const { metadata, dropped } = redactMetadata(
			{ role: "admin", email: "a@b.c" },
			{ metadata: ["role"] },
			limits,
		);
		expect(metadata).toEqual({ role: "admin" });
		expect(dropped).toEqual(["email"]);
	});

	it("drops secret-looking keys even when an event allows any key", () => {
		const { metadata } = redactMetadata(
			{ apiKey: "sk_1", sessionToken: "s", password: "p", ok: 1 },
			{},
			limits,
		);
		expect(metadata).toEqual({ ok: 1 });
	});

	it("drops nested secret-looking keys and cuts long strings", () => {
		const { metadata } = redactMetadata(
			{ nested: { token: "t", name: "abcdefghijklmnop" } },
			{},
			limits,
		);
		expect(metadata).toEqual({ nested: { name: "abcdefghij…" } });
	});

	it("replaces oversized metadata", () => {
		const big = Object.fromEntries(
			Array.from({ length: 40 }, (_, i) => [`k${i}`, "0123456789"]),
		);
		expect(redactMetadata(big, {}, limits).metadata).toEqual({
			truncated: true,
		});
	});

	it("returns undefined for empty metadata", () => {
		expect(redactMetadata({}, {}, limits).metadata).toBeUndefined();
	});
});

describe("hashAuditIdentifier", () => {
	it("is stable, keyed and not the input", async () => {
		const a = await hashAuditIdentifier("user-1");
		expect(a).toMatch(/^[0-9a-f]{32}$/);
		expect(await hashAuditIdentifier("user-1")).toBe(a);
		expect(await hashAuditIdentifier("user-2")).not.toBe(a);
	});
});

describe("hash secret", () => {
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
	});

	it("fails in production without AUDIT_HASH_SECRET — no hard-coded or auth-secret fallback", async () => {
		vi.stubEnv("NODE_ENV", "production");
		vi.stubEnv("AUDIT_HASH_SECRET", "");
		vi.stubEnv("BETTER_AUTH_SECRET", "b".repeat(32));
		await expect(hashAuditIdentifier("user-1")).rejects.toThrow(
			/AUDIT_HASH_SECRET/,
		);
	});

	it("uses a dev fallback with a warning outside production", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		vi.stubEnv("NODE_ENV", "development");
		vi.stubEnv("AUDIT_HASH_SECRET", "");
		// Fresh module: the warning is said once per process.
		vi.resetModules();
		const fresh = await import("../audit-redact");
		expect(await fresh.hashAuditIdentifier("user-1")).toMatch(/^[0-9a-f]{32}$/);
		expect(warn).toHaveBeenCalledWith(
			expect.stringContaining("AUDIT_HASH_SECRET"),
		);
	});

	it("is keyed by AUDIT_HASH_SECRET", async () => {
		vi.stubEnv("AUDIT_HASH_SECRET", "x".repeat(32));
		const a = await hashAuditIdentifier("user-1");
		vi.stubEnv("AUDIT_HASH_SECRET", "y".repeat(32));
		expect(await hashAuditIdentifier("user-1")).not.toBe(a);
	});

	it("reports a missing secret at boot only when production needs one", () => {
		const needs = {
			capture: { failedSignInIdentifier: "hash" as const },
			privacy: { identity: { system: "keep" as const, org: "keep" as const } },
		};
		const none = {
			capture: { failedSignInIdentifier: "none" as const },
			privacy: { identity: { system: "keep" as const, org: "keep" as const } },
		};
		const pseudo = {
			...none,
			privacy: {
				identity: { system: "keep" as const, org: "pseudonymize" as const },
			},
		};
		const prod = { NODE_ENV: "production" };
		expect(auditHashSecretProblem(needs, prod)).toMatch(/AUDIT_HASH_SECRET/);
		expect(auditHashSecretProblem(pseudo, prod)).toMatch(/AUDIT_HASH_SECRET/);
		expect(auditHashSecretProblem(none, prod)).toBeNull();
		expect(
			auditHashSecretProblem(needs, {
				...prod,
				AUDIT_HASH_SECRET: "s".repeat(32),
			}),
		).toBeNull();
		expect(
			auditHashSecretProblem(needs, { ...prod, AUDIT_HASH_SECRET: "short" }),
		).toMatch(/32/);
		expect(
			auditHashSecretProblem(needs, { NODE_ENV: "development" }),
		).toBeNull();
	});
});

describe("applyIdentityMode", () => {
	const event = {
		action: "org.member.removed",
		eventId: "org.member.removed",
		actorType: "user" as const,
		actorId: "user-1",
		userId: "user-1",
		impersonatorId: "admin-1",
		organizationId: "org-1",
		targetType: "user",
		targetId: "user-2",
		ip: "203.0.113.77",
		userAgent: "Mozilla/5.0",
		metadata: {
			role: "member",
			impersonatedBy: "admin-1",
			targetUserId: "user-2",
			identifierHash: "abc",
		},
	};

	it("keep leaves the event as it is", async () => {
		expect(await applyIdentityMode(event, "keep")).toEqual(event);
	});

	/**
	 * Regression: the old anonymize switch only hashed the actor and
	 * impersonator — metadata.impersonatedBy, a user targetId and the actor
	 * of security.account.deleted stayed in clear.
	 */
	it("pseudonymize hashes every user-identifying field, stable per value", async () => {
		const out = await applyIdentityMode(event, "pseudonymize");
		const pseudonym = /^anon_[0-9a-f]{32}$/;
		expect(out.userId).toBeNull();
		expect(out.actorId).toMatch(pseudonym);
		expect(out.impersonatorId).toMatch(pseudonym);
		expect(out.targetId).toMatch(pseudonym);
		expect(out.ip).toMatch(pseudonym);
		expect(out.userAgent).toMatch(pseudonym);
		expect(out.metadata?.impersonatedBy).toBe(out.impersonatorId);
		expect(out.metadata?.targetUserId).toBe(out.targetId);
		expect(out.metadata?.role).toBe("member");
		expect(out.organizationId).toBe("org-1");
		const again = await applyIdentityMode(event, "pseudonymize");
		expect(again.actorId).toBe(out.actorId);
	});

	it("pseudonymize hashes the actor of an event without userId (account deleted)", async () => {
		const out = await applyIdentityMode(
			{ ...event, userId: null, actorId: "user-9", targetId: "user-9" },
			"pseudonymize",
		);
		expect(out.actorId).toMatch(/^anon_/);
		expect(out.actorId).toBe(out.targetId);
	});

	it("leaves non-user targets and system actors alone", async () => {
		const out = await applyIdentityMode(
			{
				...event,
				actorType: "provider" as const,
				actorId: "creem",
				userId: null,
				targetType: "subscription",
				targetId: "sub-1",
			},
			"pseudonymize",
		);
		expect(out.actorId).toBe("creem");
		expect(out.targetId).toBe("sub-1");
	});

	it("anonymize removes every user-identifying field irreversibly", async () => {
		const out = await applyIdentityMode(event, "anonymize");
		expect(out).toMatchObject({
			userId: null,
			actorId: null,
			impersonatorId: null,
			targetId: null,
			ip: null,
			userAgent: null,
			organizationId: "org-1",
			targetType: "user",
		});
		expect(out.metadata).toEqual({ role: "member" });
	});
});
