/**
 * Audit events of authentication, account security and organizations. Writes only enqueue:
 * no auth flow waits for or fails on the audit log. User targets carry their id only.
 * Docs: observability/logging/audit-events
 */
import { eraseAuditPersonalData, getOrganizationById } from "@fuutu/db";
import {
	type AuditChange,
	type AuditEventIdInput,
	audit,
	canHashAuditIdentifiers,
	createLogger,
	getActiveAuditConfig,
	hashAuditIdentifier,
} from "@fuutu/logs";

const log = createLogger({ scope: "auth:audit" });

export type AuditableUser = {
	id: string;
};

export type AuditableSession = {
	userId: string;
	activeOrganizationId?: string | null;
	ipAddress?: string | null;
	userAgent?: string | null;
	/** Admin user id on sessions started by impersonation. */
	impersonatedBy?: string | null;
};

/** Records a sign-up without PII; subject data stays on the erasable `User` row. */
export async function logSignUp(user: AuditableUser): Promise<void> {
	await audit.record("auth.sign_up", {
		userId: user.id,
		targetType: "user",
		targetId: user.id,
		source: "auth",
	});
}

/**
 * One row per new session (refreshes record nothing). An impersonation start stays out of the
 * customer's organization log and carries no IP/user agent: those belong to support staff.
 */
export async function logSessionCreated(
	session: AuditableSession,
): Promise<void> {
	if (session.impersonatedBy) {
		await audit.record("auth.session.created", {
			userId: session.userId,
			organizationId: null,
			impersonatorId: session.impersonatedBy,
			ip: null,
			userAgent: null,
			source: "auth",
			details: { impersonatedBy: session.impersonatedBy },
		});
		return;
	}
	await audit.record("auth.session.created", {
		userId: session.userId,
		organizationId: session.activeOrganizationId ?? null,
		ip: session.ipAddress ?? null,
		userAgent: session.userAgent ?? null,
		source: "auth",
	});
}

export type ApiKeyRevocationReason = "password_reset" | "mailbox_proof";

/** Account recovery revoked all of a user's keys; records only the count, never key ids. */
export async function logApiKeysRevoked(input: {
	userId: string;
	count: number;
	reason: ApiKeyRevocationReason;
}): Promise<void> {
	if (input.count <= 0) return;
	await audit.record("api_key.revoked_by_recovery", {
		userId: input.userId,
		organizationId: null,
		source: "auth",
		details: { count: input.count, reason: input.reason },
	});
}

/** A password reset by mail link (no session; user known from the token). */
export async function logPasswordReset(userId: string): Promise<void> {
	await audit.record("security.password.reset", {
		userId,
		targetType: "user",
		targetId: userId,
		source: "auth",
	});
}

/** A verified email change; neither address is stored. */
export async function logEmailChanged(userId: string): Promise<void> {
	await audit.record("security.email.changed", {
		userId,
		targetType: "user",
		targetId: userId,
		source: "auth",
	});
}

/** Erases the account from audit rows after flushing queued rows; never throws so deletion goes on. */
export async function eraseAccountFromAuditLog(user: {
	id: string;
	email?: string | null;
}): Promise<void> {
	try {
		await audit.flush();
		await eraseAuditPersonalData({ email: user.email, userId: user.id });
	} catch (error) {
		log.error("audit erasure on account deletion failed", {
			userId: user.id,
			error: error instanceof Error ? error.message : String(error),
		});
	}
}

/** The account is gone, so the row keeps the id only (`userId` would dangle). */
export async function logAccountDeleted(userId: string): Promise<void> {
	await audit.record("security.account.deleted", {
		userId: null,
		actorType: "user",
		actorId: userId,
		targetType: "user",
		targetId: userId,
		source: "auth",
	});
}

/** Recorded before Better Auth clears the session; impersonation ends keep support's IP and the org log out. */
export async function logSignOut(session: {
	userId: string;
	impersonatedBy?: string | null;
}): Promise<void> {
	if (session.impersonatedBy) {
		await audit.record("auth.sign_out", {
			userId: session.userId,
			organizationId: null,
			impersonatorId: session.impersonatedBy,
			ip: null,
			userAgent: null,
			source: "auth",
			details: { impersonatedBy: session.impersonatedBy },
		});
		return;
	}
	await audit.record("auth.sign_out", {
		userId: session.userId,
		source: "auth",
	});
}

type AuthRequest = {
	path: string | undefined;
	body: unknown;
	/** `ctx.context.returned`: the response or Better Auth's `APIError`. */
	returned: unknown;
	user: { id: string; twoFactorEnabled?: boolean | null } | null | undefined;
};

type PathEvent = (
	request: AuthRequest & { userId: string },
) => { id: AuditEventIdInput; fields?: Record<string, unknown> } | null;

const field = (body: unknown, key: string): string | undefined => {
	const value = (body as Record<string, unknown> | null | undefined)?.[key];
	return typeof value === "string" ? value : undefined;
};

/** Successful Better Auth endpoints → their audit event. Sign-in success is logged by `logSessionCreated`. */
export const AUTH_PATH_EVENTS: Readonly<Record<string, PathEvent>> = {
	"/change-password": () => ({ id: "security.password.changed" }),
	"/two-factor/disable": () => ({ id: "security.two_factor.disabled" }),
	// Enabling completes with a signed-in user's first verified code; a sign-in's 2FA step has no session.
	"/two-factor/verify-totp": ({ user }) =>
		user && user.twoFactorEnabled === false
			? { id: "security.two_factor.enabled" }
			: null,
	"/passkey/verify-registration": ({ returned }) => ({
		id: "security.passkey.added",
		fields: {
			targetType: "passkey",
			targetId: field(returned, "id"),
			targetLabel: field(returned, "name"),
		},
	}),
	"/passkey/delete-passkey": ({ body }) => ({
		id: "security.passkey.removed",
		fields: { targetType: "passkey", targetId: field(body, "id") },
	}),
	"/revoke-session": () => ({ id: "auth.session.revoked" }),
	"/revoke-sessions": () => ({
		id: "auth.session.revoked",
		fields: { details: { all: true } },
	}),
	"/revoke-other-sessions": () => ({
		id: "auth.session.revoked",
		fields: { details: { all: true } },
	}),
	"/organization/leave": ({ body, userId }) => ({
		id: "org.member.left",
		fields: {
			organizationId: field(body, "organizationId") ?? null,
			targetType: "user",
			targetId: userId,
		},
	}),
};

const SIGN_IN_PATHS: Readonly<Record<string, { method: string; key: string }>> =
	{
		"/sign-in/email": { method: "email", key: "email" },
		"/sign-in/username": { method: "username", key: "username" },
	};

function errorStatus(returned: unknown): number | null {
	if (!returned || typeof returned !== "object") return null;
	const status = (returned as { statusCode?: unknown }).statusCode;
	return typeof status === "number" && status >= 400 ? status : null;
}

/** `hooks.after`: records the audit event of a Better Auth request. Never throws. */
export async function recordAuthRequest(request: AuthRequest): Promise<void> {
	const path = request.path;
	if (!path) return;
	try {
		const status = errorStatus(request.returned);
		const signIn = SIGN_IN_PATHS[path];
		if (signIn && status !== null) {
			await recordFailedSignIn(request.body, signIn, status);
			return;
		}
		if (status !== null || !request.user) return;
		const event = AUTH_PATH_EVENTS[path]?.({
			...request,
			userId: request.user.id,
		});
		if (!event) return;
		await audit.record(event.id, {
			userId: request.user.id,
			source: "auth",
			...event.fields,
		});
	} catch {
		// Audit must never break an auth flow.
	}
}

async function recordFailedSignIn(
	body: unknown,
	signIn: { method: string; key: string },
	status: number,
): Promise<void> {
	const { capture } = getActiveAuditConfig();
	// 429 is the rate limiter, not a credential check.
	if (!capture.failedSignIns || status === 429) return;
	const identifier = field(body, signIn.key)?.trim().toLowerCase();
	await audit.record("auth.sign_in.failed", {
		userId: null,
		actorType: "anonymous",
		outcome: "failure",
		source: "auth",
		details: {
			method: signIn.method,
			reason: status === 403 ? "forbidden" : "invalid_credentials",
			identifierHash:
				identifier &&
				capture.failedSignInIdentifier === "hash" &&
				// Production without AUDIT_HASH_SECRET: no identifier at all.
				canHashAuditIdentifiers()
					? await hashAuditIdentifier(identifier)
					: undefined,
		},
	});
}

type OrgUser = { id: string };
type OrgRef = {
	id: string;
	name?: string | null;
	slug?: string | null;
	logo?: string | null;
};
type MemberRef = { userId: string; organizationId: string; role: string };
type InvitationRef = {
	id: string;
	organizationId: string;
	email?: string | null;
	role?: string | null;
};

const orgEvent = (
	id: AuditEventIdInput,
	fields: {
		organizationId: string;
		/** The acting user, when Better Auth names them (else the request's actor). */
		actorId?: string;
		targetType?: string;
		targetId?: string;
		targetLabel?: string | null;
		details?: Record<string, unknown>;
		changes?: Record<string, AuditChange>;
		/** Not (yet) a member: org admins only ever see their own members' IP and user agent. */
		actorOutsideOrg?: true;
	},
) =>
	audit
		.record(id, {
			...(fields.actorId ? { userId: fields.actorId } : {}),
			...(fields.actorOutsideOrg ? { ip: null, userAgent: null } : {}),
			organizationId: fields.organizationId,
			targetType: fields.targetType,
			targetId: fields.targetId,
			targetLabel: fields.targetLabel,
			details: fields.details,
			changes: fields.changes,
		})
		.catch(() => {
			// Audit must never break an organization change.
		});

const invitationTarget = (invitation: InvitationRef) => ({
	organizationId: invitation.organizationId,
	targetId: invitation.id,
	// Personal data: follows `privacy.identity`.
	targetLabel: invitation.email ?? null,
	details: { role: invitation.role ?? undefined },
});

const orgSnapshots = new Map<string, { org: OrgRef; at: number }>();
const SNAPSHOT_TTL_MS = 60_000;
const snapshotKey = (organizationId: string, userId: string) =>
	`${organizationId}:${userId}`;

/** Remembers name, slug and logo before an update so `org.updated` can store `{ from, to }`. Never throws. */
export async function snapshotOrganizationBeforeUpdate(data: {
	user: OrgUser;
	member: { organizationId: string };
}): Promise<void> {
	try {
		const now = Date.now();
		for (const [key, entry] of orgSnapshots) {
			if (now - entry.at > SNAPSHOT_TTL_MS) orgSnapshots.delete(key);
		}
		const org = await getOrganizationById(data.member.organizationId);
		if (org) {
			orgSnapshots.set(snapshotKey(org.id, data.user.id), { org, at: now });
		}
	} catch {
		// Without the snapshot the row still names the changed fields.
	}
}

const ORG_CHANGE_FIELDS = ["name", "slug", "logo"] as const;

function organizationChanges(before: OrgRef | undefined, after: OrgRef) {
	if (!before) return { changedFields: undefined, changes: undefined };
	const changedFields = ORG_CHANGE_FIELDS.filter(
		(field) => (before[field] ?? null) !== (after[field] ?? null),
	);
	return {
		changedFields,
		changes: {
			name: { from: before.name, to: after.name },
			slug: { from: before.slug, to: after.slug },
			// Only whether a logo is set.
			logo: { from: !!before.logo, to: !!after.logo },
		},
	};
}

/**
 * Audit part of `organizationHooks`, for member actions only (support writes `admin.*` rows).
 * Where Better Auth passes the affected user instead of the actor, the actor comes from the audit context.
 */
export const organizationAuditHooks = {
	afterCreateOrganization: ({
		organization,
		user,
	}: {
		organization: OrgRef;
		user: OrgUser;
	}) =>
		orgEvent("org.created", {
			organizationId: organization.id,
			actorId: user.id,
			targetId: organization.id,
			targetLabel: organization.name,
			details: { name: organization.name, slug: organization.slug },
		}),
	beforeUpdateOrganization: snapshotOrganizationBeforeUpdate,
	afterUpdateOrganization: ({
		organization,
		user,
	}: {
		organization: OrgRef | null;
		user: OrgUser;
	}) => {
		if (!organization) return Promise.resolve();
		const key = snapshotKey(organization.id, user.id);
		const before = orgSnapshots.get(key)?.org;
		orgSnapshots.delete(key);
		const { changedFields, changes } = organizationChanges(
			before,
			organization,
		);
		return orgEvent("org.updated", {
			organizationId: organization.id,
			actorId: user.id,
			targetId: organization.id,
			targetLabel: organization.name,
			details: { changedFields },
			changes,
		});
	},
	afterDeleteOrganization: ({
		organization,
		user,
	}: {
		organization: OrgRef;
		user: OrgUser;
	}) =>
		orgEvent("org.deleted", {
			organizationId: organization.id,
			actorId: user.id,
			targetId: organization.id,
			targetLabel: organization.name,
			details: { name: organization.name, slug: organization.slug },
		}),
	afterAddMember: ({ member }: { member: MemberRef }) =>
		orgEvent("org.member.added", {
			organizationId: member.organizationId,
			targetId: member.userId,
			details: { role: member.role },
		}),
	afterRemoveMember: ({ member }: { member: MemberRef }) =>
		orgEvent("org.member.removed", {
			organizationId: member.organizationId,
			targetId: member.userId,
			details: { role: member.role },
		}),
	afterUpdateMemberRole: ({
		member,
		previousRole,
	}: {
		member: MemberRef;
		previousRole: string;
	}) =>
		orgEvent("org.member.role_changed", {
			organizationId: member.organizationId,
			targetId: member.userId,
			changes: { role: { from: previousRole, to: member.role } },
		}),
	afterCreateInvitation: ({
		invitation,
		inviter,
	}: {
		invitation: InvitationRef;
		inviter: OrgUser;
	}) =>
		orgEvent("org.invitation.created", {
			...invitationTarget(invitation),
			actorId: inviter.id,
		}),
	afterCancelInvitation: ({
		invitation,
		cancelledBy,
	}: {
		invitation: InvitationRef;
		cancelledBy: OrgUser;
	}) =>
		orgEvent("org.invitation.canceled", {
			...invitationTarget(invitation),
			actorId: cancelledBy.id,
		}),
	afterAcceptInvitation: ({
		invitation,
		user,
	}: {
		invitation: InvitationRef;
		user: OrgUser;
	}) =>
		orgEvent("org.invitation.accepted", {
			...invitationTarget(invitation),
			actorId: user.id,
		}),
	afterRejectInvitation: ({
		invitation,
		user,
	}: {
		invitation: InvitationRef;
		user: OrgUser;
	}) =>
		orgEvent("org.invitation.rejected", {
			...invitationTarget(invitation),
			actorId: user.id,
			actorOutsideOrg: true,
		}),
};
