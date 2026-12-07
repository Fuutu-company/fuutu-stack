// Better Auth only enforces length, so direct `/api/auth/*` calls would skip the complexity rules.
import { APIError } from "better-auth/api";
import { validatePassword } from "../validate-password";

const PASSWORD_PATHS: ReadonlySet<string> = new Set([
	"/sign-up/email",
	"/change-password",
	"/reset-password",
	"/set-password",
	"/admin/create-user",
	"/admin/set-user-password",
]);

/** `newPassword` wins over `password` (`/change-password` sends both); null when absent. */
function extractPassword(body: unknown): string | null {
	if (typeof body !== "object" || body === null) return null;
	const { password, newPassword } = body as {
		password?: unknown;
		newPassword?: unknown;
	};
	if (typeof newPassword === "string") return newPassword;
	return typeof password === "string" ? password : null;
}

export function assertPasswordPolicy(path: string, body: unknown): void {
	if (!PASSWORD_PATHS.has(path)) return;
	const password = extractPassword(body);
	if (password === null) return;
	if (validatePassword(password) !== null) {
		throw new APIError("BAD_REQUEST", {
			message: "Password does not meet the required complexity rules.",
		});
	}
}
