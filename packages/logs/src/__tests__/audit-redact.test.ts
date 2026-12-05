import { afterEach, describe, expect, it, vi } from "vitest";
import {
	applyIdentityMode,
	auditHashSecretProblem,
	hashAuditIdentifier,
	isSensitiveAuditKey,
	redactMetadata,
	scrubAuditMetadata,
} from "../audit-redact";

const limits = { maxStringLength: 10, maxMetadataBytes: 200 };

describe("redactMetadata", () => {
	it("keeps only the event's allowed keys", () => {
		const { metadata, dropped } = redactMetadata(
			{ details: { role: "admin", email: "a@b.c" } },
			{ details: { role: "string" } },
			limits,
		);
		expect(metadata).toEqual({ role: "admin" });
		expect(dropped).toEqual(["email"]);
	});

	it("drops secret-looking keys even when an event allows any key", () => {
		const { metadata } = redactMetadata(
			{ details: { apiKey: "sk_1", sessionToken: "s", password: "p", ok: 1 } },
			{},
			limits,
		);
		expect(metadata).toEqual({ ok: 1 });
	});

	it("drops nested secret-looking keys and cuts long strings", () => {
		const { metadata } = redactMetadata(
			{ details: { nested: { token: "t", name: "abcdefghijklmnop" } } },
			{},
			limits,
		);
		expect(metadata).toEqual({ nested: { name: "abcdefghij…" } });
	});

	it("replaces oversized metadata", () => {
		const big = Object.fromEntries(
			Array.from({ length: 40 }, (_, i) => [`k${i}`, "0123456789"]),
		);
		expect(redactMetadata({ details: big }, {}, limits).metadata).toEqual({
			truncated: true,
		});
	});

	it("returns undefined for empty metadata", () => {
		expect(redactMetadata({}, {}, limits).metadata).toBeUndefined();
	});

	it("drops secret-looking keys even when the schema lists them", () => {
		const { metadata, dropped } = redactMetadata(
			{ details: { secret: "s", name: "k" } },
			{ details: { secret: "string", name: "string" } },
			limits,
		);
		expect(metadata).toEqual({ name: "k" });
		expect(dropped).toEqual(["secret"]);
	});

	it("drops values of the wrong type and normalizes dates and lists", () => {
		const { metadata, dropped } = redactMetadata(
			{
				details: {
					rows: "12",
					all: true,
					at: new Date("2026-01-02T00:00:00Z"),
					scopes: ["a", 1, { x: 1 }],
				},
			},
			{
				details: {
					rows: "number",
					all: "boolean",
					at: "date",
					scopes: "list",
				},
			},
			{ maxStringLength: 64, maxMetadataBytes: 4096 },
		);
		expect(metadata).toEqual({
			all: true,
			at: "2026-01-02T00:00:00.000Z",
			scopes: ["a", 1],
		});
		expect(dropped).toEqual(["rows"]);
	});

	it("keeps changes of allowlisted fields that really changed", () => {
		const { metadata, dropped } = redactMetadata(
			{
				changes: {
					role: { from: "member", to: "admin" },
					name: { from: "a", to: "a" },
					password: { from: "x", to: "y" },
					plan: { from: "free", to: "pro" },
				},
			},
			{ changes: { role: "string", name: "string", password: "string" } },
			limits,
		);
		expect(metadata).toEqual({
			changes: { role: { from: "member", to: "admin" } },
		});
		expect(dropped.sort()).toEqual(["password", "plan"]);
	});

	it("stores the target label and never lets a detail claim a reserved key", () => {
		const { metadata, dropped } = redactMetadata(
			{ details: { targetLabel: "x", changes: "y" }, targetLabel: "CI key" },
			{},
			limits,
		);
		expect(metadata).toEqual({ targetLabel: "CI key" });
		expect(dropped.sort()).toEqual(["changes", "targetLabel"]);
	});
});

describe("applyIdentityMode — catalog personal fields", () => {
	const event = {
		action: "org.invitation.created",
		targetType: "invitation",
		targetId: "inv_1",
		metadata: {
			role: "member",
			targetLabel: "bob@example.com",
			changes: { email: { from: "a@x.io", to: "b@x.io" } },
		},
	};
	const personal = {
		details: new Set<string>(),
		changes: new Set(["email"]),
		targetLabel: true,
	};

	it("anonymize removes a personal label and personal changes", async () => {
		const out = await applyIdentityMode(event, "anonymize", personal);
		expect(out.metadata).toEqual({ role: "member" });
		expect(out.targetId).toBeNull();
	});

	it("pseudonymize replaces them with stable pseudonyms", async () => {
		const out = await applyIdentityMode(event, "pseudonymize", personal);
		const meta = out.metadata as Record<string, unknown> & {
			changes: { email: { from: string; to: string } };
		};
		expect(meta.role).toBe("member");
		expect(meta.targetLabel).toMatch(/^anon_[0-9a-f]{32}$/);
		expect(meta.changes.email.from).toMatch(/^anon_/);
		expect(meta.changes.email.to).not.toBe(meta.changes.email.from);
	});

	it("keep stores everything as it is", async () => {
		expect(await applyIdentityMode(event, "keep", personal)).toBe(event);
	});

	it("keeps a label of a non-personal target", async () => {
		const out = await applyIdentityMode(
			{
				action: "api_key.created",
				targetType: "api_key",
				targetId: "k1",
				metadata: { targetLabel: "CI" },
			},
			"anonymize",
		);
		expect(out.metadata).toEqual({ targetLabel: "CI" });
	});
});

describe("isSensitiveAuditKey", () => {
	it.each([
		"password",
		"newPassword",
		"passwd",
		"pwd",
		"clientSecret",
		"accessToken",
		"refresh_token",
		"apiKey",
		"api-key",
		"accessKey",
		"signingKey",
		"privateKey",
		"webhookKey",
		"key",
		"authorization",
		"auth",
		"authHeader",
		"bearer",
		"signature",
		"otp",
		"otpCode",
		"jwt",
		"idJwt",
		"passwordHash",
		"hash",
		"cookie",
		"sessionId",
		"credential",
	])("drops %s", (key) => {
		expect(isSensitiveAuditKey(key)).toBe(true);
	});

	it.each([
		"identifierHash",
		"impersonatedBy",
		"displayPrefix",
		"prefix",
		"inputKeys",
		"footprint",
		"role",
		"planId",
		"host",
		"name",
		"author",
	])("keeps %s", (key) => {
		expect(isSensitiveAuditKey(key)).toBe(false);
	});

	/**
	 * Regression (security review #4): schemaless events (`custom.*`,
	 * `system.*`) and nested json let `otp`, `signature`, `jwt` or
	 * `*Key` fields through.
	 */
	it("drops the wider set top-level and nested on schemaless events", () => {
		const { metadata } = redactMetadata(
			{
				details: {
					otp: "123456",
					signingKey: "k",
					ok: "yes",
					nested: { jwt: "eyJ", signature: "s", fine: "f" },
				},
			},
			{},
			{ maxStringLength: 64, maxMetadataBytes: 4096 },
		);
		expect(metadata).toEqual({ ok: "yes", nested: { fine: "f" } });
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

describe("scrubAuditMetadata", () => {
	it("removes the email from label, details, lists, nested values and changes", () => {
		const { metadata, changed } = scrubAuditMetadata(
			{
				role: "member",
				targetLabel: "Bob@Example.com",
				recipients: ["bob@example.com", "eve@example.com"],
				nested: { to: " BOB@example.com " },
				changes: {
					email: { from: "bob@example.com", to: "new@example.com" },
					role: { from: "member", to: "admin" },
				},
			},
			{ email: "bob@example.com" },
		);
		expect(changed).toBe(true);
		expect(metadata).toEqual({
			role: "member",
			recipients: ["eve@example.com"],
			nested: {},
			changes: { role: { from: "member", to: "admin" } },
		});
	});

	it("removes values equal to the account id, never substrings", () => {
		const { metadata } = scrubAuditMetadata(
			{ targetUserId: "u1", reason: "u1 asked", other: "u10" },
			{ userId: "u1" },
		);
		expect(metadata).toEqual({ reason: "u1 asked", other: "u10" });
	});

	it("leaves a row without the subject untouched", () => {
		const input = { role: "admin", targetLabel: "eve@example.com" };
		const result = scrubAuditMetadata(input, { email: "bob@example.com" });
		expect(result).toEqual({ metadata: input, changed: false });
	});
});
