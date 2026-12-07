import { type AppOrgRoles, appOrgRoles } from "./app-org-roles";
import {
	assignableOrgRoles,
	canChangeMemberRole,
	hasOrgPermission,
	hasRoleAtLeast,
	ORG_ROLE_HIERARCHY,
	OrgAccessControl,
	type OrgRole,
} from "./index";
import { ORG_POLICY } from "./org-policy";
import type { KnownPermission } from "./permissions";

/** Parts of a Better Auth role string (`member.role`, may be comma-joined). */
function roleParts(raw: string): string[] {
	return raw
		.split(",")
		.map((part) => part.trim())
		.filter(Boolean);
}

/** Org role resolution over the kit policy plus app roles. Exported for tests; the app uses `orgCan`. */
export function createOrgRoleResolver(appRoles: AppOrgRoles) {
	// Read here, not at module load: `index.ts` re-exports this module.
	const KIT_ROLES: ReadonlySet<string> = new Set(ORG_ROLE_HIERARCHY);
	for (const [name, role] of Object.entries(appRoles)) {
		if (KIT_ROLES.has(name)) {
			throw new Error(
				`app-org-roles: "${name}" is a kit role — app roles add new names only`,
			);
		}
		if (!KIT_ROLES.has(role.base)) {
			throw new Error(
				`app-org-roles: "${name}" has unknown base role "${String(role.base)}"`,
			);
		}
	}
	const ac = new OrgAccessControl(ORG_POLICY);
	// Own keys only — a role named "constructor" must not hit the prototype.
	const appRole = (part: string) =>
		Object.hasOwn(appRoles, part) ? appRoles[part] : undefined;

	/** Rank for role-change rules: the highest kit or base role, else member. */
	function rank(raw: string | null | undefined): OrgRole {
		let best = 0;
		for (const part of roleParts(raw ?? "")) {
			const kit = KIT_ROLES.has(part) ? (part as OrgRole) : appRole(part)?.base;
			if (kit) best = Math.max(best, ORG_ROLE_HIERARCHY.indexOf(kit));
		}
		return ORG_ROLE_HIERARCHY[best] ?? "member";
	}

	function can(
		raw: string | null | undefined,
		permission: KnownPermission,
	): boolean {
		if (!raw) return false;
		if (hasOrgPermission(ac, rank(raw), permission)) return true;
		return roleParts(raw).some(
			(part) => appRole(part)?.grants.includes(permission) === true,
		);
	}

	/** A single kit or app role name — what invite / role change accept. */
	function isRoleName(name: string): boolean {
		return KIT_ROLES.has(name) || appRole(name) !== undefined;
	}

	/** The actor holds every extra grant of `role` (kit roles have none). */
	function covers(actor: string, role: string | null | undefined): boolean {
		return roleParts(role ?? "").every((part) =>
			(appRole(part)?.grants ?? []).every((grant) => can(actor, grant)),
		);
	}

	/**
	 * Whether `actor` may give `next` to a member holding `current` (`null` = invitation): kit rank rules,
	 * and never handing out or taking away an app role's grant the actor lacks. Self-changes are the caller's rule.
	 */
	function canAssign(
		actor: string,
		current: string | null,
		next: string,
	): boolean {
		if (!isRoleName(next) || !covers(actor, next)) return false;
		if (current === null) return hasRoleAtLeast(rank(actor), rank(next));
		return (
			covers(actor, current) &&
			canChangeMemberRole(rank(actor), rank(current), rank(next))
		);
	}

	/** Whether `actor` may remove a member holding `target`: never an owner; below owner only a lower rank whose app-role grants `actor` holds. */
	function canRemove(actor: string, target: string): boolean {
		if (rank(target) === "owner") return false;
		if (rank(actor) === "owner") return true;
		return !hasRoleAtLeast(rank(target), rank(actor)) && covers(actor, target);
	}

	/** Roles `actor` may assign: kit roles highest first, then app roles in declaration order. */
	function assignable(actor: string, current: string | null = null): string[] {
		const names = [
			...assignableOrgRoles(rank(actor)),
			...Object.keys(appRoles),
		];
		return names.filter((name) => canAssign(actor, current, name));
	}

	return {
		can,
		rank,
		isRoleName,
		covers,
		canAssign,
		canRemove,
		assignable,
		/** App role names, for role pickers and input validation. */
		roleNames: (): string[] => Object.keys(appRoles),
		/** An app role's definition, or undefined for kit/unknown roles. */
		appRole,
	};
}

// Built on first use: `index.ts` re-exports this module, so the class is
// not initialised yet while this file loads.
let resolver: ReturnType<typeof createOrgRoleResolver> | undefined;

/** The app's resolver: kit roles + `appOrgRoles`. */
export function orgRoles(): ReturnType<typeof createOrgRoleResolver> {
	resolver ??= createOrgRoleResolver(appOrgRoles);
	return resolver;
}

/**
 * Whether a member with this raw Better Auth org role (may be comma-joined or an app role) holds `permission`.
 * The one org permission check, server and client. Missing role → false.
 */
export function orgCan(
	role: string | null | undefined,
	permission: KnownPermission,
): boolean {
	return orgRoles().can(role, permission);
}
