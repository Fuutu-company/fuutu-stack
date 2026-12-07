import type { SystemAccessPolicy } from "./index";
import { crud, PERMISSIONS } from "./permissions";

/**
 * Permissions by system role (`user.role`). Org updates, deletes and webhooks are org-level
 * decisions and live in ORG_POLICY.
 */
export const SYSTEM_POLICY: SystemAccessPolicy = Object.freeze({
	user: Object.freeze([
		...crud("api-key"),
		...crud("chat"),
		...crud("storage"),
		...crud("crm"),
		// System-generated: view only
		PERMISSIONS.NOTIFICATION.VIEW,
		PERMISSIONS.NOTIFICATION.UPDATE, // mark as read
		PERMISSIONS.CREDIT.VIEW,
		PERMISSIONS.ACTIVITY.VIEW,
		PERMISSIONS.PAYMENT.VIEW,
		// Update/delete gated by ORG_POLICY
		PERMISSIONS.ORGANIZATION.CREATE,
		PERMISSIONS.ORGANIZATION.VIEW,
		PERMISSIONS.USE_AI,
	]),
	admin: Object.freeze([
		...crud("user"),
		...crud("audit-log"),
		PERMISSIONS.PAYMENT.CREATE,
		PERMISSIONS.PAYMENT.UPDATE,
		PERMISSIONS.PAYMENT.DELETE,
		...crud("admin"),
		PERMISSIONS.VIEW_ADMIN,
		// A separate resource so ORGANIZATION.* stays an org-level decision.
		PERMISSIONS.ADMIN_ORGANIZATION.VIEW,
		PERMISSIONS.ADMIN_ORGANIZATION.UPDATE,
		PERMISSIONS.ADMIN_ORGANIZATION.DELETE,
		PERMISSIONS.IMPERSONATE_USER,
		// Explicit, never via crud("admin")
		PERMISSIONS.ADMIN_BILLING.VIEW,
		PERMISSIONS.ADMIN_BILLING.CREATE,
		PERMISSIONS.ADMIN_BILLING.UPDATE,
		PERMISSIONS.ADMIN_BILLING.DELETE,
	]),
});
