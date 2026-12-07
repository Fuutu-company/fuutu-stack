import type { OrgAccessPolicy } from "./index";
import { crud, PERMISSIONS } from "./permissions";

/**
 * Permissions by org role (`member.role`). Admin and owner tiers add management, not more resource access.
 * Notifications are user-scoped and live in SYSTEM_POLICY.
 */
export const ORG_POLICY: OrgAccessPolicy = Object.freeze({
	member: Object.freeze([
		// API keys: no DELETE; members revoke only keys they created.
		PERMISSIONS.API_KEY.VIEW,
		PERMISSIONS.API_KEY.CREATE,
		PERMISSIONS.API_KEY.UPDATE,
		...crud("chat"),
		// Organization-logos writes also need ORGANIZATION.UPDATE (storage module).
		...crud("storage"),
		...crud("crm"),
		PERMISSIONS.WEBHOOK.VIEW,
		PERMISSIONS.CREDIT.VIEW,
		PERMISSIONS.ACTIVITY.VIEW,
		PERMISSIONS.PAYMENT.VIEW,
		PERMISSIONS.ORGANIZATION.VIEW,
	]),
	admin: Object.freeze([
		// Revoke/delete any org API key, an admin's included
		PERMISSIONS.API_KEY.DELETE,
		// Webhooks keep receiving org events after their creator leaves
		PERMISSIONS.WEBHOOK.CREATE,
		PERMISSIONS.WEBHOOK.UPDATE,
		PERMISSIONS.WEBHOOK.DELETE,
		PERMISSIONS.ORGANIZATION.UPDATE,
		PERMISSIONS.INVITE_MEMBER,
		PERMISSIONS.REMOVE_MEMBER,
		PERMISSIONS.PAYMENT.CREATE,
		PERMISSIONS.PAYMENT.UPDATE,
		// Org audit log is sensitive: admin-only within the org
		PERMISSIONS.AUDIT_LOG.VIEW,
		PERMISSIONS.CREDIT.UPDATE,
	]),
	owner: Object.freeze([PERMISSIONS.ORGANIZATION.DELETE]),
});
