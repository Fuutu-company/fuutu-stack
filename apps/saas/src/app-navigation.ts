import type {
	AppAccountNavItem,
	AppAdminNavItem,
	AppOrgSettingsNavItem,
} from "./modules/app/components/nav-config";

/**
 * App-owned — the kit never changes this file's content after release;
 * fill it for your app.
 *
 * Extra sidebar items and breadcrumb labels, merged into the kit lists.
 * `titleKey` is an i18n key under `navigation.*` and must be unique (a
 * collision throws); `after` anchors behind a kit item, else appended. The
 * sidebar is a convenience only — pages still enforce access server-side.
 *
 * ```ts
 * export const appOrgSettingsNavItems: readonly AppOrgSettingsNavItem[] = [
 *   { titleKey: "projects", segment: "projects", after: "members",
 *     permission: PERMISSIONS.ORGANIZATION.UPDATE },
 * ];
 * export const appBreadcrumbLabels = { projects: "breadcrumb.projects" };
 * ```
 */
export const appOrgSettingsNavItems: readonly AppOrgSettingsNavItem[] = [];

/** Account-settings group (`/settings`): `href` is an absolute path. */
export const appAccountNavItems: readonly AppAccountNavItem[] = [];

/** Admin group (`/admin`, system admins only): `href` is an absolute path. */
export const appAdminNavItems: readonly AppAdminNavItem[] = [];

/** Segment → i18n key under `navigation.*`; kit segments keep their kit label. */
export const appBreadcrumbLabels: Readonly<Record<string, string>> = {};
