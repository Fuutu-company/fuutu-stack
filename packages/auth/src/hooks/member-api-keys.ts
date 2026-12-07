// Verification rejects a non-member's org key, but a rejoin would revive it, so leaving revokes for good.
import { revokeOrgApiKeysForUser } from "@fuutu/db";

/** A failed revoke aborts the removal (fail closed). */
export async function revokeApiKeysOfRemovedMember(member: {
	organizationId: string;
	userId: string;
}): Promise<void> {
	await revokeOrgApiKeysForUser(member.organizationId, member.userId);
}

/** `/organization/leave` runs no organizationHooks; only after leaving succeeded. */
export async function revokeApiKeysAfterLeave(input: {
	path: string | undefined;
	returned: unknown;
	body: unknown;
	userId: string | undefined;
}): Promise<void> {
	if (input.path !== "/organization/leave") return;
	if (input.returned instanceof Error || !input.userId) return;
	const organizationId =
		typeof input.body === "object" &&
		input.body !== null &&
		"organizationId" in input.body
			? input.body.organizationId
			: undefined;
	if (typeof organizationId !== "string" || !organizationId) return;
	await revokeOrgApiKeysForUser(organizationId, input.userId);
}
