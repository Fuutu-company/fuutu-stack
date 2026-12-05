/**
 * Audit events of authentication, account security and organizations —
 * catalog ids from `@fuutu/logs` (`audit-catalog.ts`).
 *
 * - `databaseHooks` (index.ts): sign-up, every new session, account
 *   deletion.
 * - `hooks.before` / `hooks.after` (security/index.ts): the Better Auth
 *   endpoints in `AUTH_PATH_EVENTS` — sign-out, failed sign-ins, password,
 *   2FA, passkeys, session revocation, leaving an organization.
 * - `organizationHooks` (index.ts, `organizationAuditHooks`): the
 *   organization, its members and invitations.
 *
 * Writes only enqueue (`audit.record`) — no auth flow waits for, or fails
 * on, the audit log. Inside an API request the actor, IP and user agent
 * come from the request's audit context (`@fuutu/logs/server`).
 *
 * PII of accounts stays on the erasable `User` row: user targets carry
 * their id only (the log reads the name when shown); a failed sign-in
 * keeps at most a keyed hash of the identifier. An invitation's label is
 * the invitee's email — personal data the catalog marks as such, so
 * `auditConfig.privacy.identity` pseudonymizes or removes it.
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
	/** Set on sessions started by `admin.users.impersonate` (admin user id). */
	impersonatedBy?: string | null;
};

/**
 * Records a sign-up. PII (email, name, …) is intentionally NOT persisted —
 * the audit log is outside the delete-user flow; subject data stays on the
 * `User` row and is joined at read time via `userId`.
 */
export async function logSignUp(user: AuditableUser): Promise<void> {
	await audit.record("auth.sign_up", {
		userId: user.id,
		targetType: "user",
		targetId: user.id,
		source: "auth",
	});
}

/**
 * Recorded by Better Auth's `session.create.after` hook. Each row is one
 * new session — interactive sign-in, multi-session logins and
 * impersonation starts. Refreshes update the row and record nothing.
 * An impersonation start stays out of the customer's organization log
 * and carries no IP/user agent — those belong to support staff.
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

/** Why account recovery revoked a user's API keys. */
export type ApiKeyRevocationReason = "password_reset" | "mailbox_proof";

/**
 * Account recovery (password reset, a mailbox proof taking over an
 * unverified account) revokes every live key of the user, org keys
 * included — CI and server integrations stop. Recorded so it is not
 * silent; only the count, never key ids or material.
 */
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

/** A password reset by mail link (no session — the user is known from the token). */
export async function logPasswordReset(userId: string): Promise<void> {
	await audit.record("security.password.reset", {
		userId,
		targetType: "user",
		targetId: userId,
		source: "auth",
	});
}

/** A verified email change — neither address is stored. */
export async function logEmailChanged(userId: string): Promise<void> {
	await audit.record("security.email.changed", {
		userId,
		targetType: "user",
		targetId: userId,
		source: "auth",
	});
}

/**
 * Account deletion: the person's email and account id leave every audit
 * row's label, details and changes (`eraseAuditPersonalData`) — e.g. their
 * email as the invitee of an organization's invitation. Queued rows are
 * written first so none escapes. Never throws: a failure is logged and the
 * deletion goes on.
 */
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

/** The account is gone — the row keeps the id only (`userId` would dangle). */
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

/**
 * A sign-out — recorded before Better Auth clears the session. Ending an
 * impersonation session names the admin and, like its start, keeps the
 * support agent's IP and user agent and the customer's org log out.
 */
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
	/** `ctx.context.returned` — the response, or Better Auth's `APIError`. */
	returned: unknown;
	/** The signed-in user, when the endpoint resolved a session. */
	user: { id: string; twoFactorEnabled?: boolean | null } | null | undefined;
};

type PathEvent = (
	request: AuthRequest & { userId: string },
) => { id: AuditEventIdInput; fields?: Record<string, unknown> } | null;

const field = (body: unknown, key: string): string | undefined => {
	const value = (body as Record<string, unknown> | null | undefined)?.[key];
	return typeof value === "string" ? value : undefined;
};

/**
 * Successful Better Auth endpoints → their audit event. Sign-in success
 * is the new session (`logSessionCreated`), sign-up the new user.
 */
export const AUTH_PATH_EVENTS: Readonly<Record<string, PathEvent>> = {
	"/change-password": () => ({ id: "security.password.changed" }),
	"/two-factor/disable": () => ({ id: "security.two_factor.disabled" }),
	// Enabling completes with the first verified code of a signed-in user
	// who has no 2FA yet; a sign-in's 2FA step has no session.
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

/** Sign-in endpoints whose failures are recorded (`auth.sign_in.failed`). */
const SIGN_IN_PATHS: Readonly<Record<string, { method: string; key: string }>> =
	{
		"/sign-in/email": { method: "email", key: "email" },
		"/sign-in/username": { method: "username", key: "username" },
	};

/** Better Auth's `APIError` (or any error response) — duck-typed. */
function errorStatus(returned: unknown): number | null {
	if (!returned || typeof returned !== "object") return null;
	const status = (returned as { statusCode?: unknown }).statusCode;
	return typeof status === "number" && status >= 400 ? status : null;
}

/**
 * `hooks.after`: records the audit event of a Better Auth request — a
 * successful endpoint from `AUTH_PATH_EVENTS`, or a failed sign-in.
 * Never throws.
 */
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
		/**
		 * The actor is not (yet) a member — keep their IP and user agent out:
		 * org admins only ever see their own members' client data.
		 */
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
	// The invitee's email — personal data (catalog), follows privacy.identity.
	targetLabel: invitation.email ?? null,
	details: { role: invitation.role ?? undefined },
});

/** Before-values of an organization update, from `beforeUpdateOrganization` to `afterUpdateOrganization`. */
const orgSnapshots = new Map<string, { org: OrgRef; at: number }>();
const SNAPSHOT_TTL_MS = 60_000;
const snapshotKey = (organizationId: string, userId: string) =>
	`${organizationId}:${userId}`;

/**
 * `beforeUpdateOrganization`: remembers name, slug and logo before the
 * update so `org.updated` can store them as `{ from, to }` — one read on
 * a rare action. Never throws.
 */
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
			// A logo is a URL — only whether one is set.
			logo: { from: !!before.logo, to: !!after.logo },
		},
	};
}

/**
 * Audit part of the organization plugin's `organizationHooks` — runs for
 * member actions only (support actions write `admin.*` rows instead,
 * admin-support.ts). Where Better Auth passes the affected user rather
 * than the actor (remove, role change), the actor comes from the
 * request's audit context. Every value comes from the hook's arguments —
 * no extra read, except the before-values of an organization update.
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
