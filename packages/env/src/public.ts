import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";
import { appClientEnv, appClientRuntimeEnv } from "./app-env";
import { mergeAppEnv } from "./merge-app-env";

/** Shared by every env surface so all apps validate the consent domain identically. */
export const cookieDomainSchema = z
	.string()
	.max(253)
	.regex(
		/^\.?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i,
	)
	.optional();

const kitClientEnv = {
	NEXT_PUBLIC_MARKETING_URL: z.url().optional(),
	NEXT_PUBLIC_SAAS_URL: z.url().optional(),
	NEXT_PUBLIC_DOCS_URL: z.url().optional(),
	NEXT_PUBLIC_ANALYTICS_PROVIDER: z
		.enum(["umami", "plausible", "pirsch", "mixpanel", "ga4", "noop"])
		.optional(),
	NEXT_PUBLIC_ANALYTICS_REQUIRE_CONSENT: z.stringbool().optional(),
	NEXT_PUBLIC_ANALYTICS_SHOW_CONSENT_BANNER: z.stringbool().optional(),
	NEXT_PUBLIC_ANALYTICS_CONSENT_DOMAIN: cookieDomainSchema,
	NEXT_PUBLIC_UMAMI_WEBSITE_ID: z.string().optional(),
	NEXT_PUBLIC_UMAMI_SCRIPT_URL: z.url().optional(),
	// So the navbar reads this project's signed-in hint; unset in production.
	NEXT_PUBLIC_AUTH_COOKIE_PREFIX: z
		.string()
		.regex(/^[a-z0-9-]+$/)
		.optional(),
};

/** Public apps (marketing, docs) get only `NEXT_PUBLIC_*` vars, so they cannot import server secrets. */
export const publicEnvOptions = {
	shared: {
		NODE_ENV: z
			.enum(["development", "production", "test"])
			.default("development"),
	},
	// A key the kit defines throws at load.
	client: mergeAppEnv(kitClientEnv, appClientEnv, "client"),
	runtimeEnv: {
		...appClientRuntimeEnv,
		NODE_ENV: process.env.NODE_ENV,
		NEXT_PUBLIC_MARKETING_URL: process.env.NEXT_PUBLIC_MARKETING_URL,
		NEXT_PUBLIC_SAAS_URL: process.env.NEXT_PUBLIC_SAAS_URL,
		NEXT_PUBLIC_DOCS_URL: process.env.NEXT_PUBLIC_DOCS_URL,
		NEXT_PUBLIC_ANALYTICS_PROVIDER: process.env.NEXT_PUBLIC_ANALYTICS_PROVIDER,
		NEXT_PUBLIC_ANALYTICS_REQUIRE_CONSENT:
			process.env.NEXT_PUBLIC_ANALYTICS_REQUIRE_CONSENT,
		NEXT_PUBLIC_ANALYTICS_SHOW_CONSENT_BANNER:
			process.env.NEXT_PUBLIC_ANALYTICS_SHOW_CONSENT_BANNER,
		NEXT_PUBLIC_ANALYTICS_CONSENT_DOMAIN:
			process.env.NEXT_PUBLIC_ANALYTICS_CONSENT_DOMAIN,
		NEXT_PUBLIC_UMAMI_WEBSITE_ID: process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID,
		NEXT_PUBLIC_UMAMI_SCRIPT_URL: process.env.NEXT_PUBLIC_UMAMI_SCRIPT_URL,
		NEXT_PUBLIC_AUTH_COOKIE_PREFIX: process.env.NEXT_PUBLIC_AUTH_COOKIE_PREFIX,
	},
};

/** Safe for modules shared with the client, where `@fuutu/env/saas` would pull in server secrets. */
export const env = createEnv({
	server: {},
	...publicEnvOptions,
	emptyStringAsUndefined: true,
});
