/**
 * Better Auth's 2FA plugin only challenges password sign-ins; magic link, OTP or social sign-in would
 * skip the second factor. This guard refuses such a session before it exists. Passkeys stay allowed
 * (a device-bound second-factor-equivalent).
 */
import { APIError } from "better-auth/api";

export const TWO_FACTOR_REQUIRED = "TWO_FACTOR_REQUIRED";

// Plugins the kit leaves off are listed too, so adding one never skips 2FA
// (classified in __tests__/second-factor-coverage.test.ts).
/** Browser redirects (GET), answered with a redirect to the error page. */
const REDIRECT_PATHS: ReadonlySet<string> = new Set([
	"/magic-link/verify",
	"/callback/:id",
	"/callback/:id/oauth-proxy",
	"/oauth2/callback/:providerId",
]);

/** `fetch` calls (POST), answered with a 403. */
const JSON_PATHS: ReadonlySet<string> = new Set([
	"/sign-in/social",
	"/one-tap/callback",
	"/sign-in/email-otp",
	"/siwe/verify",
	"/phone-number/verify",
]);

export async function assertSecondFactorForNewSession(input: {
	path: string | undefined;
	userId: string;
	findUser: (userId: string) => Promise<Record<string, unknown> | null>;
	errorPageUrl: () => string;
	redirect: (url: string) => Error;
}): Promise<void> {
	const { path } = input;
	if (!path || !(REDIRECT_PATHS.has(path) || JSON_PATHS.has(path))) return;
	const user = await input.findUser(input.userId);
	if (user?.twoFactorEnabled !== true) return;
	if (JSON_PATHS.has(path)) {
		throw new APIError("FORBIDDEN", {
			message: "Sign in with your password and authentication code",
			code: TWO_FACTOR_REQUIRED,
		});
	}
	const url = new URL(input.errorPageUrl());
	url.searchParams.set("error", TWO_FACTOR_REQUIRED);
	throw input.redirect(url.toString());
}

/**
 * Better Auth links the provider account BEFORE the session is refused, which would leave it linked
 * to the 2FA user. New links for a 2FA user only come from the authenticated `/link-social` flow.
 */
export async function assertSecondFactorForNewAccountLink(input: {
	path: string | undefined;
	userId: string;
	isLinkFlow: () => Promise<boolean>;
	findUser: (userId: string) => Promise<Record<string, unknown> | null>;
	errorPageUrl: () => string;
	redirect: (url: string) => Error;
}): Promise<void> {
	const { path } = input;
	if (!path || !(REDIRECT_PATHS.has(path) || JSON_PATHS.has(path))) return;
	if (await input.isLinkFlow()) return;
	await assertSecondFactorForNewSession(input);
}
