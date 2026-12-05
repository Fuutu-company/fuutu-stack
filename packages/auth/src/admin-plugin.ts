/**
 * The admin plugin instance Better Auth runs (`index.ts`) — built once from
 * `adminPluginOptions`, so the account-deletion guard can ask this same
 * instance for permissions (security/index.ts).
 */
import { admin } from "better-auth/plugins";
import { adminPluginOptions } from "./admin-options";

export const adminPlugin = admin(adminPluginOptions);
