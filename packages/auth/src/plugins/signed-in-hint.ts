/**
 * Cosmetic `<prefix>.signed_in=1` cookie for the marketing site, mirroring the session cookie's lifetime.
 * No token, no user data, not httpOnly: the app still verifies the session on every request.
 */
import {
	DEFAULT_AUTH_COOKIE_PREFIX,
	SIGNED_IN_HINT_VALUE,
	sharedCookieDomain,
} from "@fuutu/utils/signed-in-hint";
import type { BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";

/** `"auto"`: shared parent of app + marketing URL; `"host-only"`; or a domain. */
export type SignedInHintDomainSetting = "auto" | "host-only" | (string & {});

export type SessionCookieChange =
	| { signedIn: true; maxAge: number | undefined }
	| { signedIn: false };

/** What the response's Set-Cookie entries do to the session cookie; `null` when untouched. */
export function sessionCookieChange(
	setCookies: readonly string[],
	sessionTokenName: string,
): SessionCookieChange | null {
	const entry = setCookies
		.filter((cookie) => cookie.startsWith(`${sessionTokenName}=`))
		.at(-1);
	if (entry === undefined) return null;
	const [pair = "", ...attributes] = entry.split(";");
	const value = pair.slice(sessionTokenName.length + 1);
	const maxAgeAttr = attributes
		.map((attribute) => attribute.trim())
		.find((attribute) => attribute.toLowerCase().startsWith("max-age="));
	const maxAge =
		maxAgeAttr === undefined
			? undefined
			: Number.parseInt(maxAgeAttr.slice("max-age=".length), 10);
	if (value === "" || (maxAge !== undefined && maxAge <= 0)) {
		return { signedIn: false };
	}
	return {
		signedIn: true,
		maxAge: Number.isFinite(maxAge) ? maxAge : undefined,
	};
}

/** `undefined` sets the cookie host-only. */
export function resolveSignedInHintDomain(
	setting: SignedInHintDomainSetting,
	saasUrl: string | undefined,
	marketingUrl: string | undefined,
): string | undefined {
	if (setting === "host-only") return undefined;
	if (setting === "auto") return sharedCookieDomain(saasUrl, marketingUrl);
	return setting.replace(/^\./, "");
}

/** Boot warnings for settings that leave the hint unread (cookie prefixes must match). */
export function signedInHintWarnings(options: {
	enabled: boolean;
	authCookiePrefix: string | undefined;
	publicCookiePrefix: string | undefined;
}): string[] {
	if (!options.enabled) return [];
	const app = options.authCookiePrefix || DEFAULT_AUTH_COOKIE_PREFIX;
	const site = options.publicCookiePrefix || DEFAULT_AUTH_COOKIE_PREFIX;
	if (app === site) return [];
	return [
		`Signed-in hint: FUUTU_AUTH_COOKIE_PREFIX is "${app}" but NEXT_PUBLIC_AUTH_COOKIE_PREFIX is "${site}" — the marketing site never sees the hint. Set both to the same value, or turn authConfig.signedInHint off.`,
	];
}

type SessionResult = { session?: { expiresAt?: Date | string } } | null;

export function signedInHint(options: {
	cookieName: string;
	domain: string | undefined;
}) {
	const { cookieName, domain } = options;
	return {
		id: "fuutu-signed-in-hint",
		hooks: {
			after: [
				{
					matcher: () => true,
					handler: createAuthMiddleware(async (ctx) => {
						const sessionToken = ctx.context.authCookies.sessionToken;
						const attributes = {
							path: "/",
							sameSite: "lax" as const,
							secure: sessionToken.attributes.secure,
							httpOnly: false,
							...(domain ? { domain } : {}),
						};
						const set = (maxAge: number | undefined) =>
							ctx.setCookie(cookieName, SIGNED_IN_HINT_VALUE, {
								...attributes,
								...(maxAge === undefined ? {} : { maxAge }),
							});
						const clear = () =>
							ctx.setCookie(cookieName, "", { ...attributes, maxAge: 0 });

						const change = sessionCookieChange(
							ctx.context.responseHeaders?.getSetCookie?.() ?? [],
							sessionToken.name,
						);
						if (change) {
							if (change.signedIn) set(change.maxAge);
							else clear();
							return;
						}

						// Backfill or clean up on the session check the app runs anyway.
						if (ctx.path !== "/get-session") return;
						const hasHint = ctx.getCookie(cookieName) === SIGNED_IN_HINT_VALUE;
						const returned = ctx.context.returned as SessionResult;
						const expiresAt = returned?.session?.expiresAt;
						if (expiresAt && !hasHint) {
							// "Remember me" off: the hint is a browser-session cookie too.
							const dontRemember = await ctx.getSignedCookie(
								ctx.context.authCookies.dontRememberToken.name,
								ctx.context.secret,
							);
							const seconds = Math.floor(
								(new Date(expiresAt).getTime() - Date.now()) / 1000,
							);
							if (dontRemember) set(undefined);
							else if (seconds > 0) set(seconds);
						} else if (!expiresAt && hasHint && returned === null) {
							clear();
						}
					}),
				},
			],
		},
	} satisfies BetterAuthPlugin;
}
