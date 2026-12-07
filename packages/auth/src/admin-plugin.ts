// Built once, so the account-deletion guard asks this same instance for permissions.
import { admin } from "better-auth/plugins";
import { adminPluginOptions } from "./admin-options";

export const adminPlugin = admin(adminPluginOptions);
