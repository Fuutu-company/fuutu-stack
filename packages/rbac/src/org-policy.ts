import type { OrgAccessPolicy } from "./index";
import { crud, PERMISSIONS } from "./permissions";

/**
 * Permissions by org role (`member.role`). A member uses the org's features and never configures it;
 * admin and owner add management and every org settings section. Notifications live in SYSTEM_POLICY.
 * Docs: organizations/rbac
 */
export const ORG_POLICY: OrgAccessPolicy = Object.freeze({
	member: Object.freeze([
		// No org API keys, credits, members, billing, webhooks or audit log: those are admin-tier.
		...crud("chat"),
		// Organization-logos writes also need ORGANIZATION.UPDATE (storage module).
		...crud("storage"),
		...crud("crm"),
		PERMISSIONS.ACTIVITY.VIEW,
		PERMISSIONS.ORGANIZATION.VIEW,
	]),
	admin: Object.freeze([
		// Org API keys: create, view and revoke/delete any of them
		PERMISSIONS.API_KEY.VIEW,
		PERMISSIONS.API_KEY.CREATE,
		PERMISSIONS.API_KEY.UPDATE,
		PERMISSIONS.API_KEY.DELETE,
		// Webhooks keep receiving org events after their creator leaves
		PERMISSIONS.WEBHOOK.VIEW,
		PERMISSIONS.WEBHOOK.CREATE,
		PERMISSIONS.WEBHOOK.UPDATE,
		PERMISSIONS.WEBHOOK.DELETE,
		PERMISSIONS.ORGANIZATION.UPDATE,
		PERMISSIONS.INVITE_MEMBER,
		PERMISSIONS.REMOVE_MEMBER,
		PERMISSIONS.PAYMENT.VIEW,
		PERMISSIONS.PAYMENT.CREATE,
		PERMISSIONS.PAYMENT.UPDATE,
		// Org audit log is sensitive: admin-only within the org
		PERMISSIONS.AUDIT_LOG.VIEW,
		PERMISSIONS.CREDIT.VIEW,
		PERMISSIONS.CREDIT.UPDATE,
		// Org settings sections (nav + route guard); a plain member sees none.
		...Object.values(PERMISSIONS.ORG_SETTINGS),
	]),
	owner: Object.freeze([PERMISSIONS.ORGANIZATION.DELETE]),
});
