import { adminRevokeUserSession } from "@fuutu/db";
import { createAuditLogger, createLogger } from "@fuutu/logs";

const log = createLogger({ scope: "auth:impersonation" });

export type ExpiredImpersonationSession = {
	id: string;
	userId: string;
	impersonatedBy?: string | null;
};

export type ImpersonationEndReason = "expired" | "lost_access";

const END_AUDIT_ACTION: Record<ImpersonationEndReason, string> = {
	expired: "admin.user.impersonate_expired",
	lost_access: "admin.user.impersonate_ended_lost_access",
};

/** Only the call that removed the row audits, so later detectors record nothing. Never throws. */
export async function endImpersonation(
	session: ExpiredImpersonationSession,
	reason: ImpersonationEndReason,
): Promise<void> {
	if (!session.impersonatedBy) return;
	try {
		const removed = await adminRevokeUserSession({
			userId: session.userId,
			sessionId: session.id,
		});
		if (removed === 0) return;
		// Created on use: the API context imports this module on every request.
		await createAuditLogger({ scope: "admin" }).record({
			action: END_AUDIT_ACTION[reason],
			userId: session.impersonatedBy,
			organizationId: null,
			metadata: { targetUserId: session.userId },
		});
	} catch (error) {
		log.warn("impersonation could not be ended", {
			reason,
			error: error instanceof Error ? error.message : String(error),
		});
	}
}

export async function endExpiredImpersonation(
	session: ExpiredImpersonationSession,
): Promise<void> {
	await endImpersonation(session, "expired");
}
