import type { OrgRole } from "./index";
import type { KnownPermission } from "./permissions";

/**
 * App-owned — the kit never changes this file's content after release;
 * fill it for your app.
 *
 * Extra organization roles, ADDED to the kit's `owner` / `admin` /
 * `member` (which you cannot redefine here — reusing one of their names
 * throws). Each role has:
 *
 * - `base`: the kit role it ranks as — its permissions are inherited, and
 *   role changes compare ranks (an admin may assign roles based on
 *   `member` or `admin`, never above itself);
 * - `grants`: extra permissions on top of `base`.
 *
 * The role is then assignable in the members page and the invite /
 * role-change API, Better Auth knows it (`packages/auth`), and every org
 * permission check (`orgCan`) honours it. Open an org settings section to
 * it by granting the section's `view` permission plus what the section
 * reads (`requires` in `settings-sections.ts`) — the arch test fails when
 * a role sees a section it cannot read. `ORG_SETTINGS.API_KEYS` and
 * `ORG_SETTINGS.CREDITS` also let the role read every member's org keys
 * or credit events, as those sections list them. A `member` base holds
 * no settings permission at all (members use the app, never configure
 * it), so grant everything a section reads, e.g. `CREDIT.VIEW` for
 * credits.
 *
 * ```ts
 * import { PERMISSIONS } from "./permissions";
 *
 * export const appOrgRoles: AppOrgRoles = {
 *   // Billing staff: read the org's plan, invoices and credits.
 *   billing: {
 *     base: "member",
 *     grants: [
 *       PERMISSIONS.ORG_SETTINGS.BILLING,
 *       PERMISSIONS.PAYMENT.VIEW,
 *       PERMISSIONS.ORG_SETTINGS.CREDITS,
 *       PERMISSIONS.CREDIT.VIEW,
 *     ],
 *   },
 * };
 * ```
 *
 * Label it in every locale under `organizations.settings.roles.<name>`.
 */
export interface AppOrgRole {
	base: OrgRole;
	grants: readonly KnownPermission[];
}

export type AppOrgRoles = Readonly<Record<string, AppOrgRole>>;

export const appOrgRoles: AppOrgRoles = {};
