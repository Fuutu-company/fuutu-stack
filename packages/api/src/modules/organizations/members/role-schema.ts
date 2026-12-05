import { ORG_ROLE_HIERARCHY, orgRoles } from "@fuutu/rbac";
import { z } from "zod";

/**
 * One org role name: a kit role or an app role (`app-org-roles.ts`).
 * Never comma-joined — the API assigns exactly one role.
 */
export const orgRoleNameSchema = z.enum([
	...[...ORG_ROLE_HIERARCHY].reverse(),
	...orgRoles().roleNames(),
] as [string, ...string[]]);
