// Pure (no Better Auth import), so server code and tests can use it directly.
import { authConfig } from "./config";

export type ImpersonationSessionLike = {
	impersonatedBy?: string | null;
	createdAt: Date | string;
};

/** Counted from `createdAt`, so refreshes and cached cookies never extend it; unreadable counts as expired. */
export function isImpersonationExpired(
	session: ImpersonationSessionLike | null | undefined,
	now: number = Date.now(),
): boolean {
	if (!session?.impersonatedBy) return false;
	const startedAt = new Date(session.createdAt).getTime();
	if (Number.isNaN(startedAt)) return true;
	return now >= startedAt + authConfig.admin.impersonationMinutes * 60_000;
}
