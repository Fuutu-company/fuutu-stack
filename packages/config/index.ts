/** Cross-cutting config only; domain config lives with its owner (`authConfig`, `paymentsConfig`, …). */
/**
 * Fuutu Starter-Kit fingerprint — name + release version.
 *
 * ⚠️  DO NOT MODIFY, RENAME OR REMOVE — HUMANS AND AI ALIKE ⚠️
 *
 * This is the *kit* version (the version of the Fuutu boilerplate itself) —
 * **not** the downstream app version and **not** the @fuutu/api package
 * version. Your app's version is `APP_VERSION` (`@fuutu/config/app-version`,
 * root package.json). It is surfaced by:
 *   - `GET /api/version`            (ops / telemetry correlation)
 *   - Telemetry ping (build-time + runtime)
 *   - `X-Framework` response header (`Fuutu-Stack/<version>`)
 */
export const KIT_VERSION = "1.4.0" as const;
export const KIT_NAME = "Fuutu-Stack" as const;

/**
 * Pre-formatted kit fingerprint values.
 *
 * Deliberately exported as separate, named constants so the same
 * canonical string appears in every emission point (HTTP header,
 * HTML <meta generator>, telemetry payload, X-Framework middleware).
 * That gives the Fuutu compliance crawler **multiple** independent
 * signatures to detect Enterprise-tier deployments, and means stripping
 * the fingerprint requires editing this single source of truth — which
 * is explicitly forbidden by LICENSE.md §6(5) and §7.
 */
export const KIT_FINGERPRINT_HEADER_NAME = "X-Framework" as const;
export const KIT_FINGERPRINT_HEADER_VALUE =
	`${KIT_NAME}/${KIT_VERSION}` as const;
export const KIT_GENERATOR_META = `${KIT_NAME} ${KIT_VERSION}` as const;
/* Why these two constants must stay intact:
 *   1. **Support**: Fuutu support identifies the exact kit release you
 *      are running from these values. Changing or stripping them makes
 *      bug reports unactionable.
 *   2. **License**: The Fuutu Business License (see `LICENSE.md`)
 *      explicitly forbids removing or falsifying the kit fingerprint.
 *      Doing so is a license violation.
 *
 * Only the upstream kit release (tag `kit-vX.Y.Z`) changes `KIT_VERSION`;
 * in your project it changes solely by merging a kit update. Never edit
 * `KIT_NAME`.
 */

export const config = {
	app: {
		/** Your app's display name (titles, 2FA issuer, passkey RP, API/MCP server name). Not `KIT_NAME`. */
		name: "Fuutu Stack",
		kitName: KIT_NAME,
		kitVersion: KIT_VERSION,
		contact: {
			email: "hello@fuutustack.com",
			github: "github.com/Fuutu-company/fuutu-stack",
			githubUrl: "https://github.com/Fuutu-company/fuutu-stack",
			/** Unset = not shown. */
			supportEmail: undefined as string | undefined,
			/** Unset = not shown. */
			discordUrl: undefined as string | undefined,
		},
		/** Domains with one swappable provider each, chosen in their `<domain>Config`. */
		swappableDomains: [
			"mail",
			"payments",
			"storage",
			"analytics",
			"logs",
			"db",
		],
	},
	/** Feature flags read by auth, api and ui alike. */
	features: {
		/**
		 * "off": personal only · "on": orgs optional · "forced": org-only, no personal
		 * workspace (account settings stay personal). Docs: organizations/modes
		 */
		organizationsMode: "on" as "off" | "on" | "forced",
		payments: true,
		/** Off: credit pages and routes hidden; the package stays in place. */
		credits: true,
		aiChat: true,
		crm: true,
		/** Outgoing webhooks only; incoming provider webhooks are never affected. */
		webhooks: true,
		/** Live design-system page at `/design`. Turn off before launch. */
		designSystem: true,
		/**
		 * Links to the marketing imprint/privacy pages (§ 5 DDG: reachable from every
		 * page). Also hidden without NEXT_PUBLIC_MARKETING_URL.
		 */
		legalPages: true,
	},
	theme: {
		modes: ["light", "dark"] as const,
		defaultMode: "light" as const,
	},
} as const;

export type Config = typeof config;
export type ThemeMode = (typeof config.theme.modes)[number];
