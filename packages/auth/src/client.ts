import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { passkeyClient } from "@better-auth/passkey/client";
import { config } from "@fuutu/config";
import type { BetterAuthClientOptions } from "better-auth";
import {
	adminClient,
	inferAdditionalFields,
	lastLoginMethodClient,
	magicLinkClient,
	multiSessionClient,
	organizationClient,
	twoFactorClient,
	usernameClient,
} from "better-auth/client/plugins";
import type { ReactAuthClient } from "better-auth/react";
import { createAuthClient } from "better-auth/react";
import { authConfig } from "./config";
import type { auth } from "./index";

// Plugins must match the server-side auth configuration (same feature gates).
const authClientOptions = {
	plugins: [
		inferAdditionalFields<typeof auth>(),
		adminClient(),
		...(authConfig.features.multiSession ? [multiSessionClient()] : []),
		...(authConfig.features.username ? [usernameClient()] : []),
		lastLoginMethodClient(),
		...(authConfig.features.magicLink ? [magicLinkClient()] : []),
		...(config.features.organizationsMode !== "off"
			? [organizationClient()]
			: []),
		...(authConfig.features.twoFactor ? [twoFactorClient()] : []),
		...(authConfig.features.passkeys ? [passkeyClient()] : []),
		...(authConfig.mcpOAuth.enabled ? [oauthProviderClient()] : []),
	],
} satisfies BetterAuthClientOptions;

export const authClient: ReactAuthClient<typeof authClientOptions> =
	createAuthClient(authClientOptions);

export type AuthClient = typeof authClient;

export type AuthClientErrorCodes = typeof authClient.$ERROR_CODES;
