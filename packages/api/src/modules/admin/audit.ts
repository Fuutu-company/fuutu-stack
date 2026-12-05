import { type AuditChange, type AuditEventIdInput, audit } from "@fuutu/logs";
import type { ManualPlanChange } from "@fuutu/payments";
import { getClientIp } from "../../client-ip";

/** Typed audit values of a manual credit grant or revoke (`admin.billing.credits_*`). */
export type ManualCreditChange = {
	kind: "credits_grant" | "credits_revoke";
	/** null on the row written before a grant creates the package. */
	packageId: string | null;
	meterKey: string;
	/** Granted amount, or the unused rest taken back (null: not known yet). */
	amount: number | null;
	validity?: "untilUsed" | "untilDate" | "untilPeriodEnd";
	expiresAt?: string | null;
	category?: string;
};

/** `admin.<domain>.<verb>`, e.g. `admin.user.ban`, `admin.org.rename`. */
export type AdminAuditAction = `admin.${string}.${string}`;

export type AdminAuditEntry = {
	action: AdminAuditAction;
	/** Defaults to the signed-in user (`context.user.id`). */
	actorUserId?: string;
	targetUserId?: string;
	targetOrganizationId?: string;
	/** An organization invitation — the invitee's email stays out. */
	targetInvitationId?: string;
	reason?: string;
	/** Names of the fields an update changed — never their values. */
	changedFields?: string[];
	/** How an action ended when it has more than one way to, e.g. `signed_out`. */
	outcome?: string;
	/** Rows an action changed (an audit erasure) — a count, never the values. */
	rows?: number;
	/** Before/after of the fields the catalog allows for `admin.*` (role, name). */
	changes?: Record<string, AuditChange>;
	/** What the log shows for an organization target (its name). */
	targetLabel?: string;
	/**
	 * `admin.billing.*`: what a manual billing change did, as typed values
	 * (plan from → to, end date from → to, term) — the change history.
	 */
	billing?: ManualPlanChange | ManualCreditChange;
};

/**
 * Audit row for a support action. `userId` is the acting admin and
 * `organizationId` stays null — customer org audit pages must not list
 * support actions. The main target (the user, else the organization or
 * invitation) is in `targetType`/`targetId`; all targets stay in the
 * details too (timelines match either). Ids only, no emails: the audit log
 * outlives user deletion.
 */
export async function recordAdminAction(
	context: AdminAuditContext,
	entry: AdminAuditEntry,
): Promise<void> {
	const { id, input } = toAuditEvent(context, entry);
	await audit.record(id, input);
}

/**
 * `recordAdminAction` that rejects when the row cannot be persisted — for
 * actions that must not run without it (impersonation start, the
 * before-rows of `runAuditedAdminAction`).
 */
export async function recordAdminActionStrict(
	context: AdminAuditContext,
	entry: AdminAuditEntry,
): Promise<void> {
	const { id, input } = toAuditEvent(context, entry);
	await audit.recordStrict(id, input);
}

type AdminAuditContext = { user: { id: string }; headers: Headers };

function toAuditEvent(context: AdminAuditContext, entry: AdminAuditEntry) {
	const { action, actorUserId, changes, targetLabel, ...rest } = entry;
	const details = Object.fromEntries(
		Object.entries(rest).filter(([, value]) => value !== undefined),
	);
	const target = entry.targetUserId
		? { targetType: "user", targetId: entry.targetUserId }
		: entry.targetOrganizationId
			? { targetType: "organization", targetId: entry.targetOrganizationId }
			: entry.targetInvitationId
				? { targetType: "invitation", targetId: entry.targetInvitationId }
				: {};
	return {
		id: action as AuditEventIdInput,
		input: {
			userId: actorUserId ?? context.user.id,
			organizationId: null,
			...target,
			ip: getClientIp(context.headers),
			userAgent: context.headers.get("user-agent"),
			details,
			...(changes ? { changes } : {}),
			...(targetLabel ? { targetLabel } : {}),
		},
	};
}

/**
 * Runs an irreversible support action audited first — no effect may exist
 * without its row (written strictly: a sink failure rejects before `run`).
 * When `run` throws, a `<action>_failed` row with the same details says
 * nothing (or not all) came of it; the error is rethrown.
 */
export async function runAuditedAdminAction<T>(
	context: AdminAuditContext,
	entry: AdminAuditEntry,
	run: () => Promise<T>,
): Promise<T> {
	await recordAdminActionStrict(context, entry);
	try {
		return await run();
	} catch (err) {
		await recordAdminAction(context, {
			...entry,
			action: `${entry.action}_failed`,
		});
		throw err;
	}
}
