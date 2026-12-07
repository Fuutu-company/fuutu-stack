import { ORG_ROLE_HIERARCHY, orgRoles } from "@fuutu/rbac";
import { z } from "zod";

/** One org role name, kit or app role; never comma-joined (the API assigns exactly one). */
export const orgRoleNameSchema = z.enum([
	...[...ORG_ROLE_HIERARCHY].reverse(),
	...orgRoles().roleNames(),
] as [string, ...string[]]);
