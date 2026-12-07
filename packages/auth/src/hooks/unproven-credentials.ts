/**
 * A mailbox proof (magic link, email OTP) of an unverified account makes Better Auth drop its
 * password, links and sessions; passkeys, TOTP, API keys and OAuth tokens would survive and keep a
 * squatter signed in, so they go too. Primary defense: verified-email-credentials.ts.
 */
/** Endpoints that call `revokeUnprovenAccountAccess` (Better Auth 1.7). */
const MAILBOX_PROOF_PATHS: ReadonlySet<string> = new Set([
	"/magic-link/verify",
	"/sign-in/email-otp",
]);

type EndpointContext = { path?: string } | null | undefined;

const pendingProofs = new WeakSet<object>();

/** Marks the request and turns 2FA off on the same write. */
export function markMailboxProof(
	data: Record<string, unknown>,
	ctx: EndpointContext,
	options: { twoFactor: boolean },
): { data: Record<string, unknown> } | undefined {
	if (!ctx?.path || !MAILBOX_PROOF_PATHS.has(ctx.path)) return;
	if (data.emailVerified !== true) return;
	pendingProofs.add(ctx);
	return {
		data: options.twoFactor ? { ...data, twoFactorEnabled: false } : data,
	};
}

export async function revokeUnprovenCredentials(
	user: { id: string },
	ctx: EndpointContext,
	deps: {
		deletePasskeys: (userId: string) => Promise<unknown>;
		deleteTwoFactor: (userId: string) => Promise<unknown>;
		revokeApiKeys: (userId: string) => Promise<unknown>;
		revokeOAuthTokens: (userId: string) => Promise<unknown>;
	},
): Promise<void> {
	if (!ctx || !pendingProofs.delete(ctx)) return;
	await deps.deletePasskeys(user.id);
	await deps.deleteTwoFactor(user.id);
	await deps.revokeApiKeys(user.id);
	await deps.revokeOAuthTokens(user.id);
}
