/**
 * Credentials that survive a password change need a proven mailbox: a squatter's passkey, TOTP or MCP
 * OAuth grant would outlive the owner's mailbox proof (and a squatter's 2FA would lock the owner out).
 */
import { APIError } from "better-auth/api";

const CREDENTIAL_PATHS: ReadonlySet<string> = new Set([
	"/passkey/generate-register-options",
	"/passkey/verify-registration",
	"/two-factor/enable",
	"/oauth2/consent",
	"/oauth2/continue",
]);

type SessionLookup = () => Promise<{
	user: { emailVerified?: boolean | null };
} | null>;

export async function assertVerifiedEmailForCredential(input: {
	path: string | undefined;
	getSession: SessionLookup;
}): Promise<void> {
	if (!input.path || !CREDENTIAL_PATHS.has(input.path)) return;
	const session = await input.getSession();
	if (!session || session.user.emailVerified === true) return;
	throw new APIError("FORBIDDEN", {
		message: "Verify your email address first",
		code: "EMAIL_NOT_VERIFIED",
	});
}
