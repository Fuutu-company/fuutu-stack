import { authConfig } from "@fuutu/auth/config";
import { ORPCError } from "@orpc/server";

/**
 * A key outlives its session and a password reset, so only a verified owner may mint one: an
 * unverified account may use someone else's address.
 */
export function assertVerifiedEmail(user: {
	emailVerified?: boolean | null;
}): void {
	if (user.emailVerified === true) return;
	throw new ORPCError("FORBIDDEN", {
		message: "Verify your email address first",
		data: { code: "EMAIL_NOT_VERIFIED" },
	});
}

/** Needs a recent sign-in: a stolen session cookie must not turn into a lasting credential. */
export function assertFreshSession(
	session: { createdAt: Date | string } | null | undefined,
	now: number = Date.now(),
): void {
	const maxAge = authConfig.session.freshSessionMaxAge * 1000;
	if (session && now - new Date(session.createdAt).getTime() < maxAge) return;
	throw new ORPCError("FORBIDDEN", {
		message: "Sign in again to continue",
		data: { code: "SESSION_NOT_FRESH" },
	});
}
