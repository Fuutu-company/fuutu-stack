import { isBanActive } from "@fuutu/auth/types";
import { getOrganizationMemberRole, verifyApiKeyWithOwner } from "@fuutu/db";
import { toSystemRole } from "@fuutu/rbac";
import { API_KEY_ADMIN_SCOPES } from "../../api-key-scopes";

type VerifiedKey = NonNullable<
	Awaited<ReturnType<typeof verifyApiKeyWithOwner>>
>;

export type ApiKeyCredential = VerifiedKey & {
	/** Org keys only. */
	orgRole: string | null;
};

/**
 * The single verify path for every API-key surface. Re-checks the owner on every use and fails closed
 * (`null`) for a banned owner, a lost membership or a former admin holding an admin scope.
 */
export async function verifyApiKeyCredential(
	rawKey: string,
): Promise<ApiKeyCredential | null> {
	const verified = await verifyApiKeyWithOwner(rawKey);
	if (!verified || isBanActive(verified.user)) return null;
	const { apiKey, user } = verified;

	const needsSystemAdmin = apiKey.scopes.some((scope) =>
		(API_KEY_ADMIN_SCOPES as readonly string[]).includes(scope),
	);
	if (needsSystemAdmin && toSystemRole(user.role) !== "admin") return null;

	if (!apiKey.organizationId) return { apiKey, user, orgRole: null };
	const orgRole = await getOrganizationMemberRole(
		apiKey.organizationId,
		user.id,
	);
	if (orgRole === null) return null;
	return { apiKey, user, orgRole };
}
