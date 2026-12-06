import type { OrgAccessPolicy } from "./index";
import { crud, PERMISSIONS } from "./permissions";

/**
 * Org policy — what a user may do based on their role WITHIN an organization.
 *
 * Source: Better-Auth `organization` plugin → `member.role`
 * Roles:  "member" | "admin" | "owner"
 *
 * Checked by: `requireOrgPermission()` / `requireOrgPermissionAccess()`
 *
 * Design principle: The org `member` base tier mirrors the system `user` base tier
 * for resources that exist in both scopes. The admin/owner tiers add management, not
 * more resource access.
 *
 * - member: full CRUD on org resources (chat, storage, crm) + view/create/update api-key + view credit/activity
 * - admin:  everything member has + view/create/update/delete webhooks, view payments, revoke/delete any org api-key, manage members, update org, manage billing (checkout, portal, cancel), manage member credit caps/shares
 * - admin also sees every org settings section (`PERMISSIONS.ORG_SETTINGS.*`)
 * - owner:  everything admin has + delete org
 *
 * Note: Notifications are NOT here — they are always user-scoped (checked via SYSTEM_POLICY).
 */
export const ORG_POLICY: OrgAccessPolicy = Object.freeze({
	member: Object.freeze([
		// A member USES the org's features and never configures the org
		// (owner decision 2026-12-06): no org API keys, credits, members,
		// billing, webhooks or audit log — those are admin-tier below.
		// Org-scoped resources — full CRUD (member can use these like a user would)
		...crud("chat"),
		// Storage: a bucket in BUCKET_WRITE_ORG_PERMISSION (api storage
		// module) also needs that permission — organization-logos writes
		// and deletes need ORGANIZATION.UPDATE.
		...crud("storage"),
		...crud("crm"),
		// View-only: their own activity.
		PERMISSIONS.ACTIVITY.VIEW,
		// Organization — view only (update/delete gated by admin/owner below)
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
		// Org management
		PERMISSIONS.ORGANIZATION.UPDATE,
		PERMISSIONS.INVITE_MEMBER,
		PERMISSIONS.REMOVE_MEMBER,
		// The org's plan and invoices, and payment management (checkouts,
		// billing portal, cancel subscription)
		PERMISSIONS.PAYMENT.VIEW,
		PERMISSIONS.PAYMENT.CREATE,
		PERMISSIONS.PAYMENT.UPDATE,
		// Org audit log is sensitive — admin-only within the org
		PERMISSIONS.AUDIT_LOG.VIEW,
		// The org's credits: balance and history, and allocation (cap
		// members, give more, see every member's usage)
		PERMISSIONS.CREDIT.VIEW,
		PERMISSIONS.CREDIT.UPDATE,
		// Org settings sections (nav + route guard; MEMBERS also lists the
		// members) — a plain member sees no org settings at all
		...Object.values(PERMISSIONS.ORG_SETTINGS),
	]),
	owner: Object.freeze([PERMISSIONS.ORGANIZATION.DELETE]),
});
