/**
 * For an unverified account Better Auth sends the change link straight to the new address, so whoever
 * holds the session could move the account. Verify the current email first.
 */
import { APIError } from "better-auth/api";

type SessionLookup = () => Promise<{
	user: { emailVerified?: boolean | null };
} | null>;

export async function assertVerifiedEmailForChange(input: {
	path: string | undefined;
	getSession: SessionLookup;
}): Promise<void> {
	if (input.path !== "/change-email") return;
	const session = await input.getSession();
	if (!session || session.user.emailVerified === true) return;
	throw new APIError("FORBIDDEN", {
		message: "Verify your current email address first",
		code: "EMAIL_NOT_VERIFIED",
	});
}
