// Impersonation lasts only while the admin may still impersonate. Server-only.
import { getUserAccessState, isUserSessionLive } from "@fuutu/db";
import {
	hasSystemPermission,
	PERMISSIONS,
	SYSTEM_POLICY,
	SystemAccessControl,
	toSystemRole,
} from "@fuutu/rbac";
import type { ImpersonationSessionLike } from "./impersonation";
import {
	type ExpiredImpersonationSession,
	endImpersonation,
} from "./impersonation-expiry";
import { isBanActive } from "./types";

const systemAC = new SystemAccessControl(SYSTEM_POLICY);

/** Admin demoted, banned or deleted: ends at once, not when the cookie-cached session runs out. */
export async function hasImpersonatorLostAccess({
	impersonatedBy,
}: ImpersonationSessionLike): Promise<boolean> {
	if (!impersonatedBy) return false;
	const impersonator = await getUserAccessState(impersonatedBy);
	return (
		!impersonator ||
		isBanActive(impersonator) ||
		!hasSystemPermission(
			systemAC,
			toSystemRole(impersonator.role),
			PERMISSIONS.IMPERSONATE_USER,
		)
	);
}

/**
 * True when an impersonation must count as signed out (row gone or impersonator lost access).
 * Lost access deletes the row, so a restored role never revives it.
 */
export async function endImpersonationIfAccessLost(
	session: ExpiredImpersonationSession & ImpersonationSessionLike,
): Promise<boolean> {
	if (!session.impersonatedBy) return false;
	const [live, lostAccess] = await Promise.all([
		isUserSessionLive({ userId: session.userId, sessionId: session.id }),
		hasImpersonatorLostAccess(session),
	]);
	if (!live) return true;
	if (!lostAccess) return false;
	await endImpersonation(session, "lost_access");
	return true;
}
