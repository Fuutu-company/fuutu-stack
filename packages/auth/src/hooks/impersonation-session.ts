/**
 * Every request of an impersonation session ends it once `impersonationMinutes` are over or the admin
 * lost the permission. Better Auth alone would keep it, and even extend it via `/get-session`.
 */
import { APIError } from "better-auth/api";
import { isImpersonationExpired } from "../impersonation";
import { endImpersonationIfAccessLost } from "../impersonation-access";
import { endExpiredImpersonation } from "../impersonation-expiry";

type ImpersonationSession = {
	id: string;
	userId: string;
	impersonatedBy?: string | null;
	createdAt: Date | string;
};

type SessionLookup = () => Promise<{ session: ImpersonationSession } | null>;

/** Checked on its result instead, so server reads get `null`, not an error. */
const GET_SESSION_PATH = "/get-session";

const UNCHECKED_PATHS: ReadonlySet<string> = new Set([
	GET_SESSION_PATH,
	"/sign-out",
]);

/** An expired impersonation, or one whose admin lost access, is ended (row deleted, audited once). */
async function isEndedImpersonation(
	session: ImpersonationSession | null | undefined,
): Promise<boolean> {
	if (!session?.impersonatedBy) return false;
	if (isImpersonationExpired(session)) {
		await endExpiredImpersonation(session);
		return true;
	}
	return endImpersonationIfAccessLost(session);
}

/** `hooks.before`: 401 `IMPERSONATION_ENDED`, `/admin/stop-impersonating` included. */
export async function assertImpersonationActive(input: {
	path: string | undefined;
	getSession: SessionLookup;
}): Promise<void> {
	if (!input.path || UNCHECKED_PATHS.has(input.path)) return;
	const current = await input.getSession();
	if (!(await isEndedImpersonation(current?.session))) return;
	throw new APIError("UNAUTHORIZED", {
		message: "Impersonation has ended",
		code: "IMPERSONATION_ENDED",
	});
}

/** `hooks.after`: true when `/get-session` returned an ended impersonation; the caller answers `null`. */
export async function isEndedImpersonationResult(input: {
	path: string | undefined;
	returned: unknown;
}): Promise<boolean> {
	if (input.path !== GET_SESSION_PATH) return false;
	return isEndedImpersonation(sessionOf(input.returned));
}

function sessionOf(returned: unknown): ImpersonationSession | null {
	if (!returned || typeof returned !== "object" || !("session" in returned)) {
		return null;
	}
	const { session } = returned;
	if (!session || typeof session !== "object") return null;
	return session as ImpersonationSession;
}
