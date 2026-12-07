/**
 * Account-takeover steps need a recent sign-in, so a stolen cookie alone cannot move the account.
 * Better Auth's `session.freshAge` stays default because it also gates `/list-sessions`.
 */
import { APIError } from "better-auth/api";
import { authConfig } from "../config";

const FRESH_SESSION_PATHS: ReadonlySet<string> = new Set([
	"/change-email",
	// A new passkey signs in later without password or 2FA code.
	"/passkey/generate-register-options",
	"/passkey/verify-registration",
]);

type SessionLookup = () => Promise<{
	session: { createdAt: Date | string };
} | null>;

/** Throws `SESSION_NOT_FRESH` when the session signed in more than `maxAgeSeconds` ago. */
export async function assertFreshSession(input: {
	path: string | undefined;
	getSession: SessionLookup;
	maxAgeSeconds?: number;
	now?: number;
}): Promise<void> {
	if (!input.path || !FRESH_SESSION_PATHS.has(input.path)) return;
	const session = await input.getSession();
	if (!session) return;
	assertSessionSignedInRecently(session.session.createdAt, input);
}

export function assertSessionSignedInRecently(
	createdAt: Date | string,
	options: { maxAgeSeconds?: number; now?: number } = {},
): void {
	const maxAge =
		(options.maxAgeSeconds ?? authConfig.session.freshSessionMaxAge) * 1000;
	const signedInAt = new Date(createdAt).getTime();
	if ((options.now ?? Date.now()) - signedInAt < maxAge) return;
	throw new APIError("FORBIDDEN", {
		message: "Sign in again to continue",
		code: "SESSION_NOT_FRESH",
	});
}
