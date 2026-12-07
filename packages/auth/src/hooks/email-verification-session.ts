/**
 * A sign-up verification link only counts in a browser signed in as that user: otherwise a squatter
 * who signed up with someone else's address gets verified by the owner's click. Change-email tokens are
 * left to Better Auth. Off with `requireEmailVerification` (unverified accounts cannot sign in then).
 */
import { APIError } from "better-auth/api";
import { verifyJWT } from "better-auth/crypto";

/** Verifies by fetch and handles the sign-in round trip. */
export const EMAIL_VERIFICATION_PAGE = "/auth/verify";

type SessionLookup = () => Promise<{ user: { email: string } } | null>;

/** Redirects to the verify page, or throws without a session or with another user's session. */
export async function assertSessionForEmailVerification(input: {
	/** False with `authConfig.signup.requireEmailVerification`. */
	enabled: boolean;
	path: string | undefined;
	query: Record<string, unknown> | undefined;
	secret: string;
	appBaseUrl: string;
	getSession: SessionLookup;
	redirect: (url: string) => Error;
}): Promise<void> {
	if (!input.enabled || input.path !== "/verify-email") return;
	const token = input.query?.token;
	if (typeof token !== "string") return;
	const payload = await verifyJWT<{ email?: unknown; requestType?: unknown }>(
		token,
		input.secret,
	);
	// Invalid or expired tokens: Better Auth answers with its own error.
	if (!payload || typeof payload.email !== "string") return;
	if (payload.requestType !== undefined) return;
	const session = await input.getSession();
	if (session?.user.email.toLowerCase() === payload.email.toLowerCase()) {
		return;
	}
	const callbackURL = input.query?.callbackURL;
	if (typeof callbackURL === "string") {
		const page = new URL(EMAIL_VERIFICATION_PAGE, input.appBaseUrl);
		page.searchParams.set("token", token);
		page.searchParams.set("callbackURL", callbackURL);
		throw input.redirect(page.toString());
	}
	if (!session) {
		throw new APIError("UNAUTHORIZED", {
			message: "Sign in to verify your email address",
			code: "SIGN_IN_TO_VERIFY_EMAIL",
		});
	}
	throw new APIError("FORBIDDEN", {
		message: "This verification link belongs to another account",
		code: "EMAIL_VERIFICATION_OTHER_ACCOUNT",
	});
}
