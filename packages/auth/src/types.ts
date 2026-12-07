// The admin plugin's `role` is not on the inferred `User` type everywhere, so call sites use these helpers instead of casts.
import {
	type KnownPermission,
	hasSystemPermission as rbacHasSystemPermission,
	type SystemAccessControl,
	type SystemRole,
	toSystemRole,
} from "@fuutu/rbac";

export type UserRole = "admin" | "user";

/** User with the admin-plugin role; `null`/`undefined` on legacy rows. */
export interface UserWithRole {
	id: string;
	email: string;
	name: string;
	image?: string | null;
	emailVerified?: boolean | null;
	createdAt?: Date | string | null;
	updatedAt?: Date | string | null;
	role?: UserRole | string | null;
	banned?: boolean | null;
	banReason?: string | null;
	banExpires?: Date | string | null;
}

/** Effective system role (normalized), defaulting to "user". */
export function getUserRole(user: UserWithRole | null | undefined): SystemRole {
	return toSystemRole(user?.role);
}

/** Whether the user's normalized system role has `permission`. */
export function userHasPermission(
	ac: SystemAccessControl,
	user: UserWithRole | null | undefined,
	permission: KnownPermission,
): boolean {
	return rbacHasSystemPermission(ac, toSystemRole(user?.role), permission);
}

/** `banned` and `banExpires` unset or in the future; an unreadable `banExpires` keeps the ban (fail closed). */
export function isBanActive(
	user: Pick<UserWithRole, "banned" | "banExpires"> | null | undefined,
	now: number = Date.now(),
): boolean {
	if (!user?.banned) return false;
	if (!user.banExpires) return true;
	const expiresAt = new Date(user.banExpires).getTime();
	return Number.isNaN(expiresAt) || expiresAt > now;
}
