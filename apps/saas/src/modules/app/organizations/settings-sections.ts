import { config } from "@fuutu/config";
import { paymentsConfig } from "@fuutu/payments/config";
import { type KnownPermission, PERMISSIONS } from "@fuutu/rbac";

/**
 * Org settings sections — the one list the settings nav
 * (`getOrgSettingsItems`) and the route guard (`requireOrgSettingsSection`)
 * both read, so a section is never shown to a role the guard turns away.
 *
 * - `view`: the permission that opens the section (nav + guard). A plain
 *   `member` holds none: members use the app and never configure the org
 *   (owner decision 2026-12-06), so they see no org settings at all.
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
			// members.list and the full-organization read list every member
			// only with this permission.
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

/**
 * Whether the viewer may open `key`, ignoring the feature flag (the guard
 * 404s a disabled section instead of redirecting).
 */
export function isOrgSettingsSectionPermitted(
	key: OrgSettingsSectionKey,
	can: OrgCan,
): boolean {
	return can(orgSettingsSection(key).view);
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
 * Where `/organizations/<slug>/settings` lands: the first section the
 * viewer sees (General for admins); null when they see none (members).
 */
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

/** Where a viewer lands who may not open a section: the org home. */
export function orgHomeHref(slug: string): string {
	return `/organizations/${slug}/dashboard`;
}

const SETTINGS_PATH = /^\/organizations\/[^/]+\/settings\/([^/?#]+)/;

/** Org pages outside `settings/` that belong to a section. */
const SECTION_PAGES: Readonly<Record<string, OrgSettingsSectionKey>> = {
	invoices: "billing",
};
const ORG_PATH =
	/^\/organizations\/([^/?#]+)\/(settings|[^/?#]+)(?:\/([^/?#]+))?/;

/**
 * The org settings gate a pathname falls under: its slug and section, or
 * section `null` for the settings index. Null for every other path (app
 * pages under settings that are not in the registry included).
 */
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
		const section = ORG_SETTINGS_SECTIONS.find((s) => s.segment === segment);
		return section ? { slug, section } : null;
	}
	const key = SECTION_PAGES[area];
	return key ? { slug, section: orgSettingsSection(key) } : null;
}

/** The section a pathname belongs to; null outside a known section. */
export function orgSettingsSectionForPath(
	pathname: string,
): OrgSettingsSection | null {
	const segment = pathname.match(SETTINGS_PATH)?.[1];
	if (!segment) return null;
	return ORG_SETTINGS_SECTIONS.find((s) => s.segment === segment) ?? null;
}
