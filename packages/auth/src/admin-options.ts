// Single source of the admin plugin options, so the plugin and the account-deletion guard never disagree.
import type { AdminOptions } from "better-auth/plugins";
import { authConfig } from "./config";

export const adminPluginOptions = {
	defaultBanReason: authConfig.admin.defaultBanReason,
	bannedUserMessage: authConfig.admin.bannedUserMessage,
	impersonationSessionDuration: authConfig.admin.impersonationMinutes * 60,
} satisfies AdminOptions;
