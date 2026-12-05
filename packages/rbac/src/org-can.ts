import { hasOrgPermission, OrgAccessControl, toOrgRole } from "./index";
import { ORG_POLICY } from "./org-policy";
import type { KnownPermission } from "./permissions";

// Built on first use: `index.ts` re-exports this module, so the class is
// not initialised yet while this file loads.
let orgAC: OrgAccessControl | undefined;

/**
 * Whether a member with this raw Better Auth org role (`member.role`, may
 * be comma-joined) holds `permission` under `ORG_POLICY`. The one check
 * for org permissions — server and client — so every caller resolves
 * roles the same way. Missing role → false (fail closed).
 */
export function orgCan(
	role: string | null | undefined,
	permission: KnownPermission,
): boolean {
	if (!role) return false;
	orgAC ??= new OrgAccessControl(ORG_POLICY);
	return hasOrgPermission(orgAC, toOrgRole(role), permission);
}
