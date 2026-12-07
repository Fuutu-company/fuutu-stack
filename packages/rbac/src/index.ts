/**
 * Two independent role systems sharing one PERMISSIONS set: system roles (`user.role`: "user" | "admin")
 * and org roles (`member.role`: "member" | "admin" | "owner"). "owner" exists only in orgs.
 * Docs: organizations/rbac
 */

import { orgRoles } from "./org-can";
import type { CrudAction } from "./permissions";

export const SYSTEM_ROLE_HIERARCHY = Object.freeze(["user", "admin"] as const);
export type SystemRole = (typeof SYSTEM_ROLE_HIERARCHY)[number];

export const ORG_ROLE_HIERARCHY = Object.freeze([
	"member",
	"admin",
	"owner",
] as const);
export type OrgRole = (typeof ORG_ROLE_HIERARCHY)[number];

/** Better Auth system role string (may be comma-separated) → RBAC role; unknown/empty → "user". */
export function toSystemRole(raw: string | null | undefined): SystemRole {
	const parts = (raw ?? "")
		.split(",")
		.map((part) => part.trim())
		.filter(Boolean);
	if (parts.includes("admin")) return "admin";
	return "user";
}

/** Better Auth org role → RBAC role (app roles rank as their `base`); unknown/empty → "member". Use `orgCan` for checks. */
export function toOrgRole(raw: string | null | undefined): OrgRole {
	// App roles (`app-org-roles.ts`) rank as their `base` kit role.
	return orgRoles().rank(raw);
}

/** Union of both role systems. */
export type Role = SystemRole | OrgRole;

/** True when `role` sits at or above `required` in the org hierarchy. */
export function hasRoleAtLeast(role: OrgRole, required: OrgRole): boolean {
	const r = ORG_ROLE_HIERARCHY.indexOf(role);
	const req = ORG_ROLE_HIERARCHY.indexOf(required);
	return r !== -1 && req !== -1 && r >= req;
}

/**
 * Never above the actor's own role; only owners may touch members at or above their level,
 * so an admin cannot demote an owner and then remove them. Callers block self-changes.
 */
export function canChangeMemberRole(
	actor: OrgRole,
	current: OrgRole,
	next: OrgRole,
): boolean {
	if (!hasRoleAtLeast(actor, next)) return false;
	return actor === "owner" || !hasRoleAtLeast(current, actor);
}

/** Roles an actor may assign, highest first. */
export function assignableOrgRoles(actor: OrgRole): OrgRole[] {
	return [...ORG_ROLE_HIERARCHY]
		.reverse()
		.filter((role) => hasRoleAtLeast(actor, role));
}

export type ResourcePermissions<TResource extends string> = {
	[A in CrudAction]: `${A}:${TResource}`;
};

/** CRUD permission strings for a resource, e.g. `"view:posts"`. */
export function createResourcePermissions<const TResource extends string>(
	resource: TResource,
): ResourcePermissions<TResource> {
	return {
		view: `view:${resource}`,
		create: `create:${resource}`,
		update: `update:${resource}`,
		delete: `delete:${resource}`,
	};
}

export type Permission = string;

export type SystemAccessPolicy<TPermission extends Permission = Permission> =
	Record<SystemRole, readonly TPermission[]>;

export class SystemAccessControl<TPermission extends Permission = Permission> {
	constructor(private readonly policy: SystemAccessPolicy<TPermission>) {}

	/** Direct grant or inherited from a higher system role. */
	can(role: SystemRole, permission: TPermission): boolean {
		const idx = SYSTEM_ROLE_HIERARCHY.indexOf(role);
		if (idx === -1) return false;
		for (const r of SYSTEM_ROLE_HIERARCHY.slice(0, idx + 1)) {
			if (this.policy[r]?.includes(permission) === true) return true;
		}
		return false;
	}

	permissionsFor(role: SystemRole): readonly TPermission[] {
		const idx = SYSTEM_ROLE_HIERARCHY.indexOf(role);
		if (idx === -1) return [];
		const set = new Set<TPermission>();
		for (const r of SYSTEM_ROLE_HIERARCHY.slice(0, idx + 1)) {
			for (const p of this.policy[r] ?? []) set.add(p);
		}
		return Array.from(set);
	}
}

export type OrgAccessPolicy<TPermission extends Permission = Permission> =
	Record<OrgRole, readonly TPermission[]>;

export class OrgAccessControl<TPermission extends Permission = Permission> {
	constructor(private readonly policy: OrgAccessPolicy<TPermission>) {}

	/** Direct grant or inherited from a higher org role. */
	can(role: OrgRole, permission: TPermission): boolean {
		const idx = ORG_ROLE_HIERARCHY.indexOf(role);
		if (idx === -1) return false;
		for (const r of ORG_ROLE_HIERARCHY.slice(0, idx + 1)) {
			if (this.policy[r]?.includes(permission) === true) return true;
		}
		return false;
	}

	permissionsFor(role: OrgRole): readonly TPermission[] {
		const idx = ORG_ROLE_HIERARCHY.indexOf(role);
		if (idx === -1) return [];
		const set = new Set<TPermission>();
		for (const r of ORG_ROLE_HIERARCHY.slice(0, idx + 1)) {
			for (const p of this.policy[r] ?? []) set.add(p);
		}
		return Array.from(set);
	}
}

export function hasSystemPermission<TPermission extends Permission>(
	ac: SystemAccessControl<TPermission>,
	role: SystemRole | null | undefined,
	permission: TPermission,
): boolean {
	if (!role) return false;
	return ac.can(role, permission);
}

export function hasOrgPermission<TPermission extends Permission>(
	ac: OrgAccessControl<TPermission>,
	role: OrgRole | null | undefined,
	permission: TPermission,
): boolean {
	if (!role) return false;
	return ac.can(role, permission);
}

type AnyAccessControl<TPermission extends Permission = Permission> =
	| SystemAccessControl<TPermission>
	| OrgAccessControl<TPermission>;

/** Returns true when `role` has view/create/update/delete for `resource`. */
export function canCRUD<
	TResource extends string,
	TPermission extends Permission,
>(
	ac: AnyAccessControl<TPermission>,
	role: Role | null | undefined,
	resource: TResource,
): Record<CrudAction, boolean> {
	const perms = createResourcePermissions(resource);
	const check = (p: string): boolean => {
		if (!role) return false;
		if (ac instanceof SystemAccessControl) {
			return ac.can(role as SystemRole, p as TPermission);
		}
		return ac.can(role as OrgRole, p as TPermission);
	};
	return {
		view: check(perms.view),
		create: check(perms.create),
		update: check(perms.update),
		delete: check(perms.delete),
	};
}

/** Binds an access-control instance to one role. */
export function createPermissionChecker<TPermission extends Permission>(
	ac: AnyAccessControl<TPermission>,
	role: Role | null | undefined,
) {
	const check = (p: TPermission): boolean => {
		if (!role) return false;
		if (ac instanceof SystemAccessControl) {
			return ac.can(role as SystemRole, p);
		}
		return ac.can(role as OrgRole, p);
	};
	return {
		role,
		can: (permission: TPermission) => check(permission),
		canAny: (permissions: readonly TPermission[]) =>
			permissions.some((p) => check(p)),
		canAll: (permissions: readonly TPermission[]) =>
			permissions.every((p) => check(p)),
	};
}

export {
	type AppOrgRole,
	type AppOrgRoles,
	appOrgRoles,
} from "./app-org-roles";
export { createOrgRoleResolver, orgCan, orgRoles } from "./org-can";
export { CRUD_ACTIONS, type CrudAction } from "./permissions";
export {
	type KnownPermission,
	ORG_POLICY,
	PERMISSIONS,
	SYSTEM_POLICY,
} from "./policy";
