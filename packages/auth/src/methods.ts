/**
 * Live sign-in methods, shared by server registration and the sign-in UI so a button never shows for an
 * unserved method. `getAuthMethods()` reads server env; client code imports the type only.
 */
import { env } from "@fuutu/env/saas";
import { authConfig } from "./config";

export type SocialProviderId = "google" | "github";

export type OAuthCredentials = {
	clientId: string | undefined;
	clientSecret: string | undefined;
};

export type MethodsConfig = {
	features: {
		emailPassword: boolean;
		magicLink: boolean;
		passkeys: boolean;
		socialLogin: boolean;
	};
	socialProviders: Record<SocialProviderId, { enabled: boolean }>;
};

export type AuthMethods = {
	emailPassword: boolean;
	magicLink: boolean;
	passkey: boolean;
	google: boolean;
	github: boolean;
};

/** Social login on, provider enabled, and both client id and secret present. */
export function isSocialProviderActive(
	id: SocialProviderId,
	credentials: OAuthCredentials,
	cfg: MethodsConfig = authConfig,
): credentials is { clientId: string; clientSecret: string } {
	return (
		cfg.features.socialLogin &&
		cfg.socialProviders[id].enabled &&
		Boolean(credentials.clientId) &&
		Boolean(credentials.clientSecret)
	);
}

export function resolveAuthMethods(
	credentials: Record<SocialProviderId, OAuthCredentials>,
	cfg: MethodsConfig = authConfig,
): AuthMethods {
	return {
		emailPassword: cfg.features.emailPassword,
		magicLink: cfg.features.magicLink,
		passkey: cfg.features.passkeys,
		google: isSocialProviderActive("google", credentials.google, cfg),
		github: isSocialProviderActive("github", credentials.github, cfg),
	};
}

export function getSocialCredentials(): Record<
	SocialProviderId,
	OAuthCredentials
> {
	return {
		google: {
			clientId: env.GOOGLE_CLIENT_ID,
			clientSecret: env.GOOGLE_CLIENT_SECRET,
		},
		github: {
			clientId: env.GITHUB_CLIENT_ID,
			clientSecret: env.GITHUB_CLIENT_SECRET,
		},
	};
}

/** Server-only. */
export function getAuthMethods(): AuthMethods {
	return resolveAuthMethods(getSocialCredentials());
}
