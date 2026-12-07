import type { OrgRole } from "./index";
import type { KnownPermission } from "./permissions";

/**
 * App-owned: extra org roles added to the kit's `owner` / `admin` / `member` (their names are reserved).
 * - `base`: the kit role it ranks as (permissions inherited, rank for role changes).
 * - `grants`: extra permissions on top of `base`.
 * To open a settings section, grant its `view` permission plus what it reads (`requires` in settings-sections.ts).
 * Example: `billing: { base: "member", grants: [PERMISSIONS.ORG_SETTINGS.BILLING, PERMISSIONS.PAYMENT.VIEW] }`.
 * Label it in every locale under `organizations.settings.roles.<name>`.
 * Docs: organizations/rbac
 */
export interface AppOrgRole {
	base: OrgRole;
	grants: readonly KnownPermission[];
}

export type AppOrgRoles = Readonly<Record<string, AppOrgRole>>;

export const appOrgRoles: AppOrgRoles = {};
