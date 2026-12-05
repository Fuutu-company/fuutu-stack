import { authConfig } from "@fuutu/auth/config";
import { config } from "@fuutu/config";
import { paymentsConfig } from "@fuutu/payments/config";
import { type KnownPermission, PERMISSIONS } from "@fuutu/rbac";

/**
 * Org settings sections — the one list the settings nav
 * (`getOrgSettingsItems`) and the route guard (`requireOrgSettingsSection`)
 * both read, so a section is never shown to a role the guard turns away.
 *
 * - `view`: the permission that opens the section (nav + guard). Without
 *   one the section is for every member ("My membership").
 * - `requires`: what the section's read procedures check server-side.
 *   The arch test asserts `view` ⇒ `requires` for every role, so a role
 *   never sees a section whose data the API refuses it.
 * - `enabled`: feature flag — off = no nav item, the route 404s.
 *
 * Server procedures stay authoritative; this list only decides what is
 * shown. Open a section to a custom role by granting its `view`
 * permission plus its `requires` (see the custom org roles recipe).
 */
export const ORG_SETTINGS_SECTION_KEYS = [
	"membership",
	"general",
	"members",
	"billing",
	"credits",
	"apiKeys",
	"webhooks",
	"auditLog",
	"danger",
] as const;

export type OrgSettingsSectionKey = (typeof ORG_SETTINGS_SECTION_KEYS)[number];

export interface OrgSettingsSection {
	key: OrgSettingsSectionKey;
	/** Route segment under `/organizations/<slug>/settings/`. */
	segment: string;
	view?: KnownPermission;
	requires: readonly KnownPermission[];
	enabled: () => boolean;
}

const always = () => true;

export const ORG_SETTINGS_SECTIONS: readonly OrgSettingsSection[] =
	Object.freeze([
		{ key: "membership", segment: "membership", requires: [], enabled: always },
		{
			key: "general",
			segment: "general",
			view: PERMISSIONS.ORG_SETTINGS.GENERAL,
			requires: [PERMISSIONS.ORGANIZATION.VIEW],
			enabled: always,
		},
		{
			key: "members",
			segment: "members",
			view: PERMISSIONS.ORG_SETTINGS.MEMBERS,
			requires: [PERMISSIONS.ORGANIZATION.VIEW],
			enabled: always,
		},
		{
			key: "billing",
			segment: "billing",
			view: PERMISSIONS.ORG_SETTINGS.BILLING,
			requires: [PERMISSIONS.PAYMENT.VIEW],
			enabled: () => paymentsConfig.billingAttachedTo === "organization",
		},
		{
			key: "credits",
			segment: "credits",
			view: PERMISSIONS.ORG_SETTINGS.CREDITS,
			requires: [PERMISSIONS.CREDIT.VIEW],
			enabled: () => paymentsConfig.creditsEnabled,
		},
		{
			key: "apiKeys",
			segment: "api-keys",
			view: PERMISSIONS.ORG_SETTINGS.API_KEYS,
			requires: [PERMISSIONS.API_KEY.VIEW],
			enabled: always,
		},
		{
			key: "webhooks",
			segment: "webhooks",
			view: PERMISSIONS.ORG_SETTINGS.WEBHOOKS,
			requires: [PERMISSIONS.WEBHOOK.VIEW],
			enabled: () => config.features.webhooks,
		},
		{
			key: "auditLog",
			segment: "audit-log",
			view: PERMISSIONS.AUDIT_LOG.VIEW,
			requires: [PERMISSIONS.AUDIT_LOG.VIEW],
			enabled: always,
		},
		{
			key: "danger",
			segment: "danger",
			view: PERMISSIONS.ORGANIZATION.DELETE,
			requires: [PERMISSIONS.ORGANIZATION.DELETE],
			enabled: always,
		},
	] satisfies OrgSettingsSection[]);

export const MEMBERSHIP_SECTION: OrgSettingsSectionKey = "membership";

/** Permission check for the viewer's org role; `undefined` → fail closed. */
export type OrgCan = (permission: KnownPermission) => boolean;

export function orgSettingsSection(
	key: OrgSettingsSectionKey,
): OrgSettingsSection {
	const section = ORG_SETTINGS_SECTIONS.find((s) => s.key === key);
	if (!section) throw new Error(`Unknown org settings section "${key}"`);
	return section;
}

/**
 * Whether the viewer may open `key`, ignoring the feature flag (the guard
 * 404s a disabled section instead of redirecting). The members section is
 * open to every member while `authConfig.organizations.memberDirectory`
 * is on (read-only; managing still needs INVITE/REMOVE_MEMBER).
 */
export function isOrgSettingsSectionPermitted(
	key: OrgSettingsSectionKey,
	can: OrgCan,
): boolean {
	const section = orgSettingsSection(key);
	if (!section.view) return true;
	if (key === "members" && authConfig.organizations.memberDirectory) {
		return true;
	}
	return can(section.view);
}

/** Feature flag on AND permitted — what the nav lists. */
export function canSeeOrgSettingsSection(
	key: OrgSettingsSectionKey,
	can: OrgCan,
): boolean {
	return (
		orgSettingsSection(key).enabled() && isOrgSettingsSectionPermitted(key, can)
	);
}

/** Sections the viewer sees, in nav order. */
export function visibleOrgSettingsSections(can: OrgCan): OrgSettingsSection[] {
	return ORG_SETTINGS_SECTIONS.filter((s) =>
		canSeeOrgSettingsSection(s.key, can),
	);
}

/**
 * Where `/organizations/<slug>/settings` lands: the first admin section the
 * viewer sees (General for admins, as before), else My membership.
 */
export function firstVisibleOrgSettingsSection(
	can: OrgCan,
): OrgSettingsSection {
	return (
		visibleOrgSettingsSections(can).find((s) => s.key !== "membership") ??
		orgSettingsSection("membership")
	);
}

export function orgSettingsSectionHref(
	slug: string,
	key: OrgSettingsSectionKey,
): string {
	return `/organizations/${slug}/settings/${orgSettingsSection(key).segment}`;
}

/** Where a member lands who may not open a section (deep link, demotion). */
export function orgMembershipHref(slug: string): string {
	return orgSettingsSectionHref(slug, "membership");
}

const SETTINGS_PATH = /^\/organizations\/[^/]+\/settings\/([^/?#]+)/;

/** The section a pathname belongs to; null outside a known section. */
export function orgSettingsSectionForPath(
	pathname: string,
): OrgSettingsSection | null {
	const segment = pathname.match(SETTINGS_PATH)?.[1];
	if (!segment) return null;
	return ORG_SETTINGS_SECTIONS.find((s) => s.segment === segment) ?? null;
}
