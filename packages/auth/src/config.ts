/** Static Better Auth configuration; secrets and env-dependent values live in @fuutu/env. */
export const authConfig = {
	/**
	 * Session lifetime in seconds (document it in your privacy policy). A revoked session or ban takes
	 * effect within `cookieCache.maxAge`. `freshSessionMaxAge`: max sign-in age for email change,
	 * passkey registration, API key creation and passwordless account deletion.
	 */
	session: {
		expiresIn: 60 * 60 * 24 * 30, // 30 days
		updateAge: 60 * 60 * 24, // 1 day
		cookieCache: {
			enabled: true,
			maxAge: 60, // 1 minute
		},
		freshSessionMaxAge: 15 * 60, // 15 minutes
	},
	rateLimiting: {
		enabled: true,
		window: 60, // seconds
		// Global per-path budget; credential endpoints use Better Auth's built-in stricter rules.
		// Re-verify those built-in rules after any better-auth bump: brute-force protection depends on them.
		max: 100,
	},
	passwordPolicy: {
		minLength: 8,
		maxLength: 128,
		requireUppercase: true,
		requireLowercase: true,
		requireNumbers: true,
		requireSpecialChars: true,
	},
	cookies: {
		sameSite: "lax" as const,
		httpOnly: true,
		// `secure` is derived by Better Auth from the BETTER_AUTH_URL protocol.
	},
	accountLinking: {
		enabled: true,
		// Providers that link into an existing account even with an unverified email.
		trustedProviders: [] as ("google" | "github")[],
	},
	admin: {
		defaultBanReason: "Violation of terms of service",
		bannedUserMessage:
			"Your account has been suspended. Please contact support if you believe this is an error.",
		// Impersonation length from its start; refreshes never extend it.
		impersonationMinutes: 60,
		// `true` re-serves Better Auth's `/api/auth/admin/*`, bypassing the audited `admin.*` procedures.
		exposeAuthEndpoints: false as boolean,
	},
	features: {
		emailPassword: true,
		magicLink: true,
		socialLogin: true,
		passkeys: true,
		twoFactor: true,
		changeEmail: true,
		// Sole owners are refused; a failed subscription cancel aborts the delete.
		deleteAccount: true,
		// Better Auth plugins the kit ships no UI for.
		username: false,
		multiSession: false,
	},
	socialProviders: {
		google: {
			enabled: true,
			scopes: ["openid", "email", "profile"],
		},
		github: {
			enabled: true,
			scopes: ["user:email"],
		},
	},
	signup: {
		enabled: true,
		requireEmailVerification: false,
		allowedDomains: [] as string[], // empty = all domains allowed
		invitationOnly: false,
	},
	organizations: {
		// "all": any user; "admin": system admins only (sales-led); "none": invitation only.
		allowUserToCreateOrganization: "all" as "all" | "admin" | "none",
		// Better Auth `organizationLimit` counts created and joined orgs. Leave unset:
		// `LIMITS.<plan>.organizations` is the per-plan cap; a number here can block members below it.
		organizationLimit: undefined as number | undefined,
		// Seconds an invitation stays valid; a resend restarts it.
		invitationExpiresIn: 48 * 60 * 60,
		// `true` re-serves Better Auth's org mutations over HTTP, bypassing the oRPC slug rules,
		// plan limits, rate limits, webhooks and role checks.
		exposeAuthEndpoints: false as boolean,
	},
	// OAuth 2.1 sign-in for MCP clients; `false` registers no OAuth plugins (API keys only).
	mcpOAuth: {
		enabled: true,
	},
	// Cosmetic `<prefix>.signed_in=1` cookie so the marketing site shows "Go to dashboard".
	// `cookieDomain: "auto"` shares it with every subdomain, third-party ones included.
	// Keep NEXT_PUBLIC_AUTH_COOKIE_PREFIX equal to FUUTU_AUTH_COOKIE_PREFIX.
	signedInHint: {
		enabled: true as boolean,
		cookieDomain: "host-only" as "auto" | "host-only" | (string & {}),
	},
	redirects: {
		afterSignIn: "/dashboard",
		afterSignOut: "/auth/sign-in",
		afterSignUp: "/onboarding",
		afterEmailVerification: "/dashboard",
		/** Better Auth `onAPIError.errorURL`. */
		error: "/auth/error",
	},
} as const;

export type AuthConfig = typeof authConfig;
