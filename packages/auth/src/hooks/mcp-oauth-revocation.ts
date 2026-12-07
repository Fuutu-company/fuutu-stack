/**
 * MCP refresh tokens outlive browser sessions, so ending sessions, changing the password or deleting a
 * consent must end them too. Password resets revoke via `onPasswordReset`.
 */
import { getOAuthConsentOwner, revokeOAuthTokensForUser } from "@fuutu/db";

const REVOKE_ALL_TOKENS_AFTER: ReadonlySet<string> = new Set([
	"/change-password",
	"/revoke-sessions",
	"/revoke-other-sessions",
]);

/** `hooks.after`: only once the endpoint succeeded. */
export async function revokeOAuthTokensAfterAccountChange(input: {
	path: string | undefined;
	returned: unknown;
	userId: string | undefined;
}): Promise<void> {
	if (!input.path || !REVOKE_ALL_TOKENS_AFTER.has(input.path)) return;
	if (input.returned instanceof Error || !input.userId) return;
	await revokeOAuthTokensForUser(input.userId);
}

/** The provider only deletes the consent row. */
export async function revokeOAuthTokensBeforeConsentDelete(input: {
	path: string | undefined;
	body: unknown;
	userId: string | undefined;
}): Promise<void> {
	if (input.path !== "/oauth2/delete-consent" || !input.userId) return;
	const id =
		typeof input.body === "object" && input.body !== null && "id" in input.body
			? input.body.id
			: undefined;
	if (typeof id !== "string" || !id) return;
	const consent = await getOAuthConsentOwner(id);
	if (!consent || consent.userId !== input.userId) return;
	await revokeOAuthTokensForUser(input.userId, consent.clientId);
}
