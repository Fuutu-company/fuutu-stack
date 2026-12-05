/**
 * The options passed to Better Auth's admin plugin — the one place they
 * live. `admin-plugin.ts` builds the plugin from them, and the
 * account-deletion guard asks that same plugin whether a caller may
 * remove users (QA K1), so a custom role, `ac` or `adminUserIds` set here
 * applies to both and the two can never disagree.
 */
import type { AdminOptions } from "better-auth/plugins";
import { authConfig } from "./config";

export const adminPluginOptions = {
	defaultBanReason: authConfig.admin.defaultBanReason,
	bannedUserMessage: authConfig.admin.bannedUserMessage,
	impersonationSessionDuration: authConfig.admin.impersonationMinutes * 60,
} satisfies AdminOptions;
