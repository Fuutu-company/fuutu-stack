/** A link proves nothing by itself: these pages report only what really happened. */

export type EmailChangeOutcome = "updated" | "pending" | "invalid";

/**
 * "updated" only when the session carries the new address from the callback;
 * the first step of the two-step change is "pending"; else "invalid".
 */
export function emailChangeOutcome(input: {
	error?: string | null;
	expectedEmail?: string | null;
	currentEmail?: string | null;
}): EmailChangeOutcome {
	const { error, expectedEmail, currentEmail } = input;
	if (error || !expectedEmail || !currentEmail) return "invalid";
	return expectedEmail.toLowerCase() === currentEmail.toLowerCase()
		? "updated"
		: "pending";
}

export async function resetLinkIsUsable(
	input: { token?: string | null; error?: string | null },
	tokenIsValid: (token: string) => Promise<boolean>,
): Promise<boolean> {
	if (input.error || !input.token) return false;
	return tokenIsValid(input.token);
}

export type EmailVerificationFailure = "sign-in" | "other-account" | "failed";

/** The sign-up link counts only for a session of the same user. */
export function emailVerificationFailure(
	code: string | undefined,
): EmailVerificationFailure {
	if (code === "SIGN_IN_TO_VERIFY_EMAIL") return "sign-in";
	if (code === "EMAIL_VERIFICATION_OTHER_ACCOUNT") return "other-account";
	return "failed";
}

export function emailVerificationSignInHref(
	token: string,
	callbackURL: string | null,
): string {
	const verify = new URLSearchParams({ token });
	if (callbackURL) verify.set("callbackURL", callbackURL);
	const redirect = `/auth/verify?${verify.toString()}`;
	return `/auth/sign-in?redirect=${encodeURIComponent(redirect)}`;
}
