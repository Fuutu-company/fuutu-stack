import {
	type AppOrgRoles,
	appOrgRoles,
	type KnownPermission,
	PERMISSIONS,
} from "@fuutu/rbac";
import type { AccessControl, Role } from "better-auth/plugins/access";
import {
	defaultAc,
	defaultRoles,
	type defaultStatements,
} from "better-auth/plugins/organization/access";

type Statements = {
	[R in keyof typeof defaultStatements]?: (typeof defaultStatements)[R][number][];
};

/** Better Auth's plugin option types (`ac`, `roles`). */
type OrgAccess = { ac: AccessControl; roles: Record<string, Role> };

/**
 * Better Auth statements an org permission implies — the Better Auth
 * endpoints behind the kit's member procedures check these themselves
 * (invite → `invitation:create`, remove → `member:delete`, role change →
 * `member:update`, …).
 */
const GRANT_STATEMENTS: Partial<Record<KnownPermission, Statements>> = {
	[PERMISSIONS.INVITE_MEMBER]: {
		invitation: ["create", "cancel"],
		member: ["create"],
	},
	[PERMISSIONS.REMOVE_MEMBER]: { member: ["delete"] },
	[PERMISSIONS.ORGANIZATION.UPDATE]: {
		organization: ["update"],
		member: ["update"],
	},
	[PERMISSIONS.ORGANIZATION.DELETE]: { organization: ["delete"] },
};

function merge(
	into: Record<string, string[]>,
	add: Readonly<Record<string, readonly string[]>>,
): void {
	for (const [resource, actions] of Object.entries(add)) {
		into[resource] = [...new Set([...(into[resource] ?? []), ...actions])];
	}
}

/**
 * `ac` + `roles` for the organization plugin: Better Auth's own roles
 * unchanged, plus one role per app role (`app-org-roles.ts`) with its base
 * role's statements and those its grants imply. Undefined without app
 * roles — the plugin then keeps its defaults.
 */
export function betterAuthOrgAccess(
	appRoles: AppOrgRoles = appOrgRoles,
): OrgAccess | undefined {
	const names = Object.keys(appRoles);
	if (names.length === 0) return undefined;
	const roles: Record<string, Role> = { ...defaultRoles };
	for (const name of names) {
		const role = appRoles[name];
		if (!role) continue;
		const statements: Record<string, string[]> = {};
		merge(statements, defaultRoles[role.base].statements);
		for (const grant of role.grants) {
			const implied = GRANT_STATEMENTS[grant];
			if (implied) merge(statements, implied);
		}
		roles[name] = defaultAc.newRole(statements as Statements) as Role;
	}
	return { ac: defaultAc as unknown as AccessControl, roles };
}
