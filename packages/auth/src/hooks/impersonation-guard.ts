/**
 * Impersonation must not change account ownership, spend money, grant third parties access or switch
 * sessions. oRPC procedures opt in with `authProcedure({ denyImpersonation: true })`.
 */
import { APIError } from "better-auth/api";

const GUARDED_PATHS: ReadonlySet<string> = new Set([
	"/change-email",
	"/change-password",
	"/link-social",
	"/unlink-account",
	"/oauth2/authorize",
	"/oauth2/consent",
	"/oauth2/continue",
	"/oauth2/update-consent",
	"/oauth2/create-client",
	"/organization/leave",
	"/organization/delete",
	"/organization/invite-member",
	"/organization/accept-invitation",
	"/get-access-token",
	"/refresh-token",
	"/account-info",
	"/oauth2/client/rotate-secret",
	"/oauth2/update-client",
	"/oauth2/delete-client",
	"/oauth2/delete-consent",
	"/oauth2/client/rotate-keys",
	"/oauth2/register",
	"/mcp-oauth/connected-apps/revoke",
	// Switching sessions would skip the audited stop.
	"/multi-session/set-active",
	"/multi-session/revoke",
	// Roles and teams are guarded although off by default, so enabling them stays covered.
	"/organization/update",
	"/organization/remove-member",
	"/organization/update-member-role",
	"/organization/cancel-invitation",
	"/organization/reject-invitation",
	"/organization/create-role",
	"/organization/update-role",
	"/organization/delete-role",
	"/organization/create-team",
	"/organization/update-team",
	"/organization/remove-team",
	"/organization/add-team-member",
	"/organization/remove-team-member",
	// The audited stop never calls these.
	"/update-user",
	"/revoke-session",
	"/revoke-sessions",
	"/revoke-other-sessions",
]);

const GUARDED_PREFIXES = ["/delete-user", "/two-factor/", "/passkey/"];

function isGuardedPath(path: string): boolean {
	return (
		GUARDED_PATHS.has(path) ||
		GUARDED_PREFIXES.some((prefix) => path.startsWith(prefix))
	);
}

type SessionLookup = () => Promise<{
	session: { impersonatedBy?: string | null };
} | null>;

/** Throws `IMPERSONATION_FORBIDDEN` for a guarded endpoint called with an impersonation session. */
export async function assertNotImpersonating(input: {
	path: string | undefined;
	getSession: SessionLookup;
}): Promise<void> {
	if (!input.path || !isGuardedPath(input.path)) return;
	const session = await input.getSession();
	if (!session?.session.impersonatedBy) return;
	throw new APIError("FORBIDDEN", {
		message: "Not allowed while impersonating a user",
		code: "IMPERSONATION_FORBIDDEN",
	});
}
