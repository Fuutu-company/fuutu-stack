/**
 * Better Auth deletes on `/delete-user` without a password while the session is under a day old, so a
 * stolen cookie would suffice: require the password, or a fresh sign-in for passwordless accounts.
 */
import { APIError } from "better-auth/api";
import { assertSessionSignedInRecently } from "./fresh-session";

export async function assertDeleteUserReauth(input: {
	path: string | undefined;
	body: unknown;
	getSession: () => Promise<{
		user: { id: string };
		session: { createdAt: Date | string };
	} | null>;
	hasPassword: (userId: string) => Promise<boolean>;
	maxAgeSeconds?: number;
	now?: number;
}): Promise<void> {
	if (input.path !== "/delete-user") return;
	const body = (input.body ?? {}) as { password?: unknown; token?: unknown };
	// A deletion token proves the mailbox; Better Auth checks it.
	if (typeof body.token === "string" && body.token) return;
	const session = await input.getSession();
	if (!session) return;
	if (await input.hasPassword(session.user.id)) {
		if (typeof body.password === "string" && body.password) return;
		throw new APIError("BAD_REQUEST", {
			message: "Enter your password to delete the account",
			code: "PASSWORD_REQUIRED",
		});
	}
	assertSessionSignedInRecently(session.session.createdAt, input);
}
