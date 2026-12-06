import { authConfig } from "@fuutu/auth/config";

/**
 * Client mirror of the server's creation gate
 * (`authConfig.organizations.allowUserToCreateOrganization`) — decides
 * whether create entry points render at all. `organizations.create`
 * stays the source of truth.
 */
export function canCreateOrganization(
	user: { role?: string | null } | null | undefined,
): boolean {
	const creation = authConfig.organizations.allowUserToCreateOrganization;
	return creation === "all" || (creation === "admin" && user?.role === "admin");
}
