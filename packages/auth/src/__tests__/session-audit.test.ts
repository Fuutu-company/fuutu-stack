import {
	type AuditEvent,
	auditConfig,
	flushAuditLogs,
	hashAuditIdentifier,
	resetAuditSinks,
	resetAuditWriterForTesting,
	setAuditConfigForTesting,
	setAuditSinks,
} from "@fuutu/logs";
import { runWithAuditContext } from "@fuutu/logs/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	eraseAccountFromAuditLog,
	logAccountDeleted,
	logApiKeysRevoked,
	logSessionCreated,
	logSignOut,
	organizationAuditHooks,
	recordAuthRequest,
} from "../hooks/audit";

const db = vi.hoisted(() => ({
	getOrganizationById: vi.fn(),
	eraseAuditPersonalData: vi.fn(),
}));
vi.mock("@fuutu/db", () => db);

let written: AuditEvent[];

beforeEach(() => {
	written = [];
	setAuditSinks([
		{
			record: async (event) => {
				written.push(event);
			},
		},
	]);
});

afterEach(() => {
	resetAuditWriterForTesting();
	resetAuditSinks();
	setAuditConfigForTesting(null);
});

const events = async () => {
	await flushAuditLogs();
	return written;
};

/** Better Auth's APIError shape as `ctx.context.returned` carries it. */
const apiError = (statusCode: number) => ({ statusCode, status: "ERR" });

describe("logSessionCreated", () => {
	it("records impersonation starts with the impersonating admin", async () => {
		await logSessionCreated({
			userId: "user-2",
			ipAddress: "203.0.113.5",
			userAgent: "UA",
			impersonatedBy: "admin-1",
		});
		expect((await events())[0]).toMatchObject({
			eventId: "auth.session.created",
			userId: "user-2",
			impersonatorId: "admin-1",
			metadata: { impersonatedBy: "admin-1" },
		});
	});

	it("keeps an impersonation start out of the customer's org log and the support IP out of the user's feed", async () => {
		await runWithAuditContext({ ip: "198.51.100.1", userAgent: "Admin" }, () =>
			logSessionCreated({
				userId: "user-2",
				activeOrganizationId: "org-1",
				ipAddress: "203.0.113.5",
				userAgent: "UA",
				impersonatedBy: "admin-1",
			}),
		);
		expect((await events())[0]).toMatchObject({
			organizationId: null,
			scope: "user",
			ip: null,
			userAgent: null,
		});
	});

	it("records a normal sign-in with its organization, IP and user agent", async () => {
		await logSessionCreated({
			userId: "user-3",
			activeOrganizationId: "org-1",
			ipAddress: "203.0.113.5",
			userAgent: "UA",
		});
		const [event] = await events();
		expect(event).toMatchObject({
			userId: "user-3",
			organizationId: "org-1",
			ip: "203.0.113.5",
			userAgent: "UA",
			source: "auth",
		});
		expect(event?.metadata).toBeUndefined();
	});
});

describe("logApiKeysRevoked", () => {
	it("records the user, the count and the reason, no key material", async () => {
		await logApiKeysRevoked({
			userId: "user-4",
			count: 3,
			reason: "password_reset",
		});
		expect((await events())[0]).toMatchObject({
			eventId: "api_key.revoked_by_recovery",
			userId: "user-4",
			organizationId: null,
			metadata: { count: 3, reason: "password_reset" },
		});
	});

	it("records nothing when no key was live", async () => {
		await logApiKeysRevoked({
			userId: "user-4",
			count: 0,
			reason: "mailbox_proof",
		});
		expect(await events()).toEqual([]);
	});
});

/**
 * Regression (security review #2): an invitee's email stored in org rows
 * stayed after the person deleted their account.
 */
describe("eraseAccountFromAuditLog", () => {
	it("erases the account's email and id after writing queued rows", async () => {
		db.eraseAuditPersonalData.mockResolvedValueOnce({ rows: 2 });
		await eraseAccountFromAuditLog({ id: "u1", email: "bob@example.com" });
		expect(db.eraseAuditPersonalData).toHaveBeenCalledWith({
			email: "bob@example.com",
			userId: "u1",
		});
	});

	it("never fails the account deletion", async () => {
		const spy = vi.spyOn(console, "error").mockImplementation(() => {});
		db.eraseAuditPersonalData.mockRejectedValueOnce(new Error("db down"));
		await expect(
			eraseAccountFromAuditLog({ id: "u1", email: "bob@example.com" }),
		).resolves.toBeUndefined();
		spy.mockRestore();
	});
});

describe("logAccountDeleted", () => {
	it("keeps the id as actor and target, never as userId", async () => {
		await logAccountDeleted("user-5");
		expect((await events())[0]).toMatchObject({
			eventId: "security.account.deleted",
			userId: null,
			actorId: "user-5",
			targetType: "user",
			targetId: "user-5",
		});
	});
});

describe("recordAuthRequest", () => {
	it("records a failed sign-in with a keyed hash of the email, never the email", async () => {
		await recordAuthRequest({
			path: "/sign-in/email",
			body: { email: " Alice@Example.com ", password: "nope" },
			returned: apiError(401),
			user: null,
		});
		const [event] = await events();
		expect(event).toMatchObject({
			eventId: "auth.sign_in.failed",
			scope: "system",
			outcome: "failure",
			actorType: "anonymous",
			metadata: {
				method: "email",
				reason: "invalid_credentials",
				identifierHash: await hashAuditIdentifier("alice@example.com"),
			},
		});
		expect(JSON.stringify(event)).not.toMatch(/alice|nope/i);
	});

	it("keeps no identifier when configured, and nothing when failed sign-ins are off", async () => {
		setAuditConfigForTesting({
			...auditConfig,
			capture: { ...auditConfig.capture, failedSignInIdentifier: "none" },
		});
		await recordAuthRequest({
			path: "/sign-in/email",
			body: { email: "a@b.c" },
			returned: apiError(401),
			user: null,
		});
		setAuditConfigForTesting({
			...auditConfig,
			capture: { ...auditConfig.capture, failedSignIns: false },
		});
		await recordAuthRequest({
			path: "/sign-in/email",
			body: { email: "a@b.c" },
			returned: apiError(401),
			user: null,
		});
		const rows = await events();
		expect(rows).toHaveLength(1);
		expect(rows[0]?.metadata).not.toHaveProperty("identifierHash");
	});

	// Review D1: production without AUDIT_HASH_SECRET falls back to "none"
	// — the attempt is recorded, its identifier is not.
	it("keeps no identifier in production without AUDIT_HASH_SECRET", async () => {
		vi.stubEnv("NODE_ENV", "production");
		vi.stubEnv("AUDIT_HASH_SECRET", "");
		try {
			await recordAuthRequest({
				path: "/sign-in/email",
				body: { email: "alice@example.com" },
				returned: apiError(401),
				user: null,
			});
		} finally {
			vi.unstubAllEnvs();
		}
		const rows = await events();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ eventId: "auth.sign_in.failed" });
		expect(rows[0]?.metadata).not.toHaveProperty("identifierHash");
	});

	it("ignores rate-limited sign-ins and successful ones", async () => {
		await recordAuthRequest({
			path: "/sign-in/email",
			body: { email: "a@b.c" },
			returned: apiError(429),
			user: null,
		});
		await recordAuthRequest({
			path: "/sign-in/email",
			body: { email: "a@b.c" },
			returned: { token: "t", user: { id: "u1" } },
			user: null,
		});
		expect(await events()).toEqual([]);
	});

	it.each([
		["/change-password", "security.password.changed"],
		["/two-factor/disable", "security.two_factor.disabled"],
		["/revoke-other-sessions", "auth.session.revoked"],
	])("records %s as %s for the signed-in user", async (path, eventId) => {
		await recordAuthRequest({
			path,
			body: {},
			returned: { status: true },
			user: { id: "u1" },
		});
		expect((await events())[0]).toMatchObject({ eventId, userId: "u1" });
	});

	it("records 2FA as enabled only for a user who had none", async () => {
		await recordAuthRequest({
			path: "/two-factor/verify-totp",
			body: {},
			returned: { token: "t" },
			user: { id: "u1", twoFactorEnabled: false },
		});
		await recordAuthRequest({
			path: "/two-factor/verify-totp",
			body: {},
			returned: { token: "t" },
			user: { id: "u1", twoFactorEnabled: true },
		});
		expect((await events()).map((e) => e.eventId)).toEqual([
			"security.two_factor.enabled",
		]);
	});

	it("records leaving an organization in its log", async () => {
		await recordAuthRequest({
			path: "/organization/leave",
			body: { organizationId: "org-1" },
			returned: { id: "m1" },
			user: { id: "u1" },
		});
		expect((await events())[0]).toMatchObject({
			eventId: "org.member.left",
			organizationId: "org-1",
			scope: "org",
			targetId: "u1",
		});
	});

	it("records nothing for failed endpoints and unknown paths", async () => {
		await recordAuthRequest({
			path: "/change-password",
			body: {},
			returned: apiError(400),
			user: { id: "u1" },
		});
		await recordAuthRequest({
			path: "/get-session",
			body: {},
			returned: {},
			user: { id: "u1" },
		});
		expect(await events()).toEqual([]);
	});
});

/**
 * Regression (#7): signing out of an impersonation session recorded the
 * support agent's IP and user agent on the customer's row, without the
 * impersonating admin.
 */
describe("logSignOut", () => {
	it("takes impersonatedBy from the session and keeps the agent's IP out", async () => {
		await runWithAuditContext(
			{ ip: "198.51.100.7", userAgent: "Support UA" },
			() => logSignOut({ userId: "user-2", impersonatedBy: "admin-1" }),
		);
		expect((await events())[0]).toMatchObject({
			eventId: "auth.sign_out",
			userId: "user-2",
			impersonatorId: "admin-1",
			organizationId: null,
			ip: null,
			userAgent: null,
			metadata: { impersonatedBy: "admin-1" },
		});
	});

	it("keeps the user's own IP on a normal sign-out", async () => {
		await runWithAuditContext({ ip: "203.0.113.5", userAgent: "UA" }, () =>
			logSignOut({ userId: "user-2" }),
		);
		expect((await events())[0]).toMatchObject({
			userId: "user-2",
			impersonatorId: null,
			ip: "203.0.113.5",
			userAgent: "UA",
		});
	});
});

describe("organizationAuditHooks", () => {
	/**
	 * Regression (#1): rejecting an invitation wrote the rejecting person's
	 * IP and user agent into the inviting org's log — they are not a
	 * member, and org admins must only see IPs of their own members.
	 */
	it("keeps a non-member's IP and user agent out of the org's log (rejected invitation)", async () => {
		await runWithAuditContext(
			{ userId: "invitee-1", ip: "203.0.113.50", userAgent: "Invitee UA" },
			() =>
				organizationAuditHooks.afterRejectInvitation({
					invitation: { id: "inv-1", organizationId: "org-1" },
					user: { id: "invitee-1" },
				}),
		);
		expect((await events())[0]).toMatchObject({
			eventId: "org.invitation.rejected",
			organizationId: "org-1",
			userId: "invitee-1",
			ip: null,
			userAgent: null,
		});
	});

	it("takes the actor from the request when Better Auth passes the affected member", async () => {
		await runWithAuditContext({ userId: "owner-1", ip: "203.0.113.9" }, () =>
			organizationAuditHooks.afterRemoveMember({
				member: { userId: "member-1", organizationId: "org-1", role: "member" },
			}),
		);
		expect((await events())[0]).toMatchObject({
			eventId: "org.member.removed",
			userId: "owner-1",
			organizationId: "org-1",
			targetType: "user",
			targetId: "member-1",
			ip: "203.0.113.9",
			metadata: { role: "member" },
		});
	});

	it("records role changes as { from, to }", async () => {
		await organizationAuditHooks.afterUpdateMemberRole({
			member: { userId: "m1", organizationId: "org-1", role: "admin" },
			previousRole: "member",
		});
		expect((await events())[0]).toMatchObject({
			eventId: "org.member.role_changed",
			targetType: "user",
			targetId: "m1",
			metadata: { changes: { role: { from: "member", to: "admin" } } },
		});
	});

	it("records which email was invited with which role", async () => {
		await organizationAuditHooks.afterCreateInvitation({
			invitation: {
				id: "inv-1",
				organizationId: "org-1",
				role: "member",
				email: "invitee@example.com",
			},
			inviter: { id: "owner-1" },
		});
		expect((await events())[0]).toMatchObject({
			eventId: "org.invitation.created",
			userId: "owner-1",
			targetType: "invitation",
			targetId: "inv-1",
			metadata: { targetLabel: "invitee@example.com", role: "member" },
		});
	});

	it("removes the invitee's email when org identities are anonymized", async () => {
		setAuditConfigForTesting({
			...auditConfig,
			privacy: {
				...auditConfig.privacy,
				identity: { system: "keep", org: "anonymize" },
			},
		});
		await organizationAuditHooks.afterCancelInvitation({
			invitation: {
				id: "inv-1",
				organizationId: "org-1",
				role: "admin",
				email: "invitee@example.com",
			},
			cancelledBy: { id: "owner-1" },
		});
		const [event] = await events();
		expect(event?.metadata).toEqual({ role: "admin" });
		expect(JSON.stringify(event)).not.toContain("invitee@example.com");
	});

	it("names the deleted organization", async () => {
		await organizationAuditHooks.afterDeleteOrganization({
			organization: { id: "org-1", name: "Acme", slug: "acme" },
			user: { id: "owner-1" },
		});
		expect((await events())[0]).toMatchObject({
			eventId: "org.deleted",
			targetId: "org-1",
			metadata: { targetLabel: "Acme", name: "Acme", slug: "acme" },
		});
	});

	it("stores an organization update as before/after", async () => {
		db.getOrganizationById.mockResolvedValueOnce({
			id: "org-1",
			name: "Acme",
			slug: "acme",
			logo: null,
		});
		await organizationAuditHooks.beforeUpdateOrganization({
			user: { id: "owner-1" },
			member: { organizationId: "org-1" },
		});
		await organizationAuditHooks.afterUpdateOrganization({
			organization: { id: "org-1", name: "Acme Inc", slug: "acme", logo: null },
			user: { id: "owner-1" },
		});
		expect((await events())[0]).toMatchObject({
			eventId: "org.updated",
			metadata: {
				targetLabel: "Acme Inc",
				changedFields: ["name"],
				changes: { name: { from: "Acme", to: "Acme Inc" } },
			},
		});
	});

	it("still records an organization update when the before-read failed", async () => {
		db.getOrganizationById.mockRejectedValueOnce(new Error("db down"));
		await organizationAuditHooks.beforeUpdateOrganization({
			user: { id: "owner-1" },
			member: { organizationId: "org-1" },
		});
		await organizationAuditHooks.afterUpdateOrganization({
			organization: { id: "org-1", name: "Acme", slug: "acme" },
			user: { id: "owner-1" },
		});
		expect((await events())[0]).toMatchObject({
			eventId: "org.updated",
			metadata: { targetLabel: "Acme" },
		});
	});
});
