/**
 * `authConfig.signup` gate in `databaseHooks.user.create.before`, so every self-registration path is
 * covered, including user-creating endpoints a plugin adds later (deny by default).
 * Docs: authentication/sign-up-rules
 */
import { APIError } from "better-auth/api";
import { authConfig } from "../config";

export interface SignupPolicy {
	enabled: boolean;
	allowedDomains: readonly string[];
}

const PROVISIONING_PATHS: ReadonlySet<string> = new Set(["/admin/create-user"]);

/** Every user-creating endpoint is sign-up unless it is provisioning, so new endpoints are gated by default. */
export function isSelfServiceSignupPath(path: string | undefined): boolean {
	if (!path) return false;
	return !PROVISIONING_PATHS.has(path);
}

/** Throws FORBIDDEN when sign-up is disabled or the email domain is not allowed. */
export function assertSignupPolicy(
	user: { email?: string | null },
	context?: { path?: string } | null,
	signup: SignupPolicy = authConfig.signup,
): void {
	if (!isSelfServiceSignupPath(context?.path)) return;

	if (!signup.enabled) {
		throw new APIError("FORBIDDEN", {
			message: "Sign-up is disabled.",
		});
	}

	if (signup.allowedDomains.length === 0) return;
	const domain = user.email?.split("@").at(-1)?.toLowerCase();
	if (
		!domain ||
		!signup.allowedDomains
			.map((allowed) => allowed.toLowerCase())
			.includes(domain)
	) {
		throw new APIError("FORBIDDEN", {
			message: "Sign-up is not allowed for this email domain.",
		});
	}
}
