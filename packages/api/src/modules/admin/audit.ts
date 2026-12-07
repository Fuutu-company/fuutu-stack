import { type AuditChange, type AuditEventIdInput, audit } from "@fuutu/logs";
import type { ManualPlanChange } from "@fuutu/payments";
import { getClientIp } from "../../client-ip";

/** Typed audit values of a manual credit grant or revoke. */
export type ManualCreditChange = {
	kind: "credits_grant" | "credits_revoke";
	/** null on the row written before a grant creates the package. */
	packageId: string | null;
	meterKey: string;
	/** Granted amount, or the unused rest taken back. */
	amount: number | null;
	validity?: "untilUsed" | "untilDate" | "untilPeriodEnd";
	expiresAt?: string | null;
	category?: string;
};

/** `admin.<domain>.<verb>`, e.g. `admin.user.ban`, `admin.org.rename`. */
export type AdminAuditAction = `admin.${string}.${string}`;

export type AdminAuditEntry = {
	action: AdminAuditAction;
	/** Defaults to the signed-in user. */
	actorUserId?: string;
	targetUserId?: string;
	targetOrganizationId?: string;
	/** The invitee's email stays out. */
	targetInvitationId?: string;
	reason?: string;
	/** Field names only, never values. */
	changedFields?: string[];
	/** E.g. `signed_out`. */
	outcome?: string;
	/** A count, never the values. */
	rows?: number;
	changes?: Record<string, AuditChange>;
	targetLabel?: string;
	billing?: ManualPlanChange | ManualCreditChange;
};

/**
 * Audit row for a support action. `organizationId` stays null so customer org logs never list support
 * actions; ids only, no emails, since the log outlives user deletion.
 */
export async function recordAdminAction(
	context: AdminAuditContext,
	entry: AdminAuditEntry,
): Promise<void> {
	const { id, input } = toAuditEvent(context, entry);
	await audit.record(id, input);
}

/** `recordAdminAction` that rejects when the row cannot be persisted. */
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
 * Runs an irreversible support action after its audit row is persisted, so no effect exists without it.
 * If `run` throws, a `<action>_failed` row follows.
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
