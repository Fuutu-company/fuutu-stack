import { findOrganizationMember } from "@fuutu/db";
import { ORPCError } from "@orpc/server";

export type OrgMemberRef = {
	id: string;
	userId: string;
	role: string;
	email?: string;
};

/**
 * Resolves a member mutation's target. `getFullOrganization` caps its member list, so a target beyond
 * it is read from the DB; otherwise an admin could demote or remove an owner of a large org.
 */
export async function findOrgMember(
	organizationId: string,
	loaded: OrgMemberRef[] | undefined,
	idOrEmail: string,
): Promise<OrgMemberRef> {
	const matches = (m: OrgMemberRef) =>
		m.id === idOrEmail || m.userId === idOrEmail || m.email === idOrEmail;
	const hit = loaded?.find(matches);
	if (hit) return hit;
	const row = await findOrganizationMember(organizationId, idOrEmail);
	if (!row) throw new ORPCError("NOT_FOUND", { message: "Member not found" });
	return row;
}
