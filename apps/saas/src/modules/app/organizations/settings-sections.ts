import { config } from "@fuutu/config";
import { paymentsConfig } from "@fuutu/payments/config";
import { type KnownPermission, PERMISSIONS } from "@fuutu/rbac";
import { appOrgSettingsNavItems } from "../../../app-navigation";

/**
 * Org settings sections: the one list the settings nav and the route guard both read.
 * - `view`: the permission that opens the section. A plain `member` holds none.
 * - `requires`: what the section's read procedures check; an arch test asserts `view` ⇒ `requires`.
 * - `enabled`: feature flag; off = no nav item, the route 404s.
 * Server procedures stay authoritative. Docs: organizations/rbac
 */
export const ORG_SETTINGS_SECTION_KEYS = [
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
	segment: string;
	view: KnownPermission;
	requires: readonly KnownPermission[];
	enabled: () => boolean;
}

const always = () => true;

export const ORG_SETTINGS_SECTIONS: readonly OrgSettingsSection[] =
	Object.freeze([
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
			// members.list and the full-organization read list every member only with this permission.
			requires: [PERMISSIONS.ORG_SETTINGS.MEMBERS],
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

/** Permission check for the viewer's org role; `undefined` → fail closed. */
export type OrgCan = (permission: KnownPermission) => boolean;

export function orgSettingsSection(
	key: OrgSettingsSectionKey,
): OrgSettingsSection {
	const section = ORG_SETTINGS_SECTIONS.find((s) => s.key === key);
	if (!section) throw new Error(`Unknown org settings section "${key}"`);
	return section;
}

/** Whether the viewer may open `key`, ignoring the feature flag (a disabled section 404s instead). */
export function isOrgSettingsSectionPermitted(
	key: OrgSettingsSectionKey,
	can: OrgCan,
): boolean {
	return can(orgSettingsSection(key).view);
}

export function canSeeOrgSettingsSection(
	key: OrgSettingsSectionKey,
	can: OrgCan,
): boolean {
	return (
		orgSettingsSection(key).enabled() && isOrgSettingsSectionPermitted(key, can)
	);
}

export function visibleOrgSettingsSections(can: OrgCan): OrgSettingsSection[] {
	return ORG_SETTINGS_SECTIONS.filter((s) =>
		canSeeOrgSettingsSection(s.key, can),
	);
}

/** Where `/organizations/<slug>/settings` lands: the first visible section, null when none (members). */
export function firstVisibleOrgSettingsSection(
	can: OrgCan,
): OrgSettingsSection | null {
	return visibleOrgSettingsSections(can)[0] ?? null;
}

export function orgSettingsSectionHref(
	slug: string,
	key: OrgSettingsSectionKey,
): string {
	return `/organizations/${slug}/settings/${orgSettingsSection(key).segment}`;
}

export function orgHomeHref(slug: string): string {
	return `/organizations/${slug}/dashboard`;
}

const SETTINGS_PATH = /^\/organizations\/[^/]+\/settings\/([^/?#]+)/;

const SECTION_PAGES: Readonly<Record<string, OrgSettingsSectionKey>> = {
	invoices: "billing",
};
const ORG_PATH =
	/^\/organizations\/([^/?#]+)\/(settings|[^/?#]+)(?:\/([^/?#]+))?/;

// An app page that replaces a kit section without its own permission takes that section's gate, as in the nav.
function appReplacementSection(segment: string): OrgSettingsSection | null {
	const item = appOrgSettingsNavItems.find(
		(i) => i.segment === segment && i.enabled !== false && !i.permission,
	);
	return item?.replaces ? orgSettingsSection(item.replaces) : null;
}

/** The settings gate a pathname falls under: slug and section (`null` = settings index); null outside settings. */
export function orgSettingsGateForPath(
	pathname: string,
): { slug: string; section: OrgSettingsSection | null } | null {
	const match = pathname.match(ORG_PATH);
	const slug = match?.[1];
	const area = match?.[2];
	if (!slug || !area) return null;
	const segment = match?.[3];
	if (area === "settings") {
		if (!segment) return { slug, section: null };
		const section =
			ORG_SETTINGS_SECTIONS.find((s) => s.segment === segment) ??
			appReplacementSection(segment);
		return section ? { slug, section } : null;
	}
	const key = SECTION_PAGES[area];
	return key ? { slug, section: orgSettingsSection(key) } : null;
}

export function orgSettingsSectionForPath(
	pathname: string,
): OrgSettingsSection | null {
	const segment = pathname.match(SETTINGS_PATH)?.[1];
	if (!segment) return null;
	return ORG_SETTINGS_SECTIONS.find((s) => s.segment === segment) ?? null;
}
