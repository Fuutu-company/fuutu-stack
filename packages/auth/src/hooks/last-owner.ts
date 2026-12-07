/**
 * An organization always keeps an owner. Better Auth checks before writing, so two owners demoting each
 * other at once both pass; the after-hook restores the demoted owner and fails the change.
 */
import {
	adminSetOrganizationMemberRole,
	countOrganizationOwners,
} from "@fuutu/db";
import { APIError } from "better-auth/api";

const OWNER = "owner";

type MemberRef = { id: string; organizationId: string; role: string };

const hasOwnerRole = (role: string | string[]) =>
	[role]
		.flat()
		.flatMap((r) => r.split(","))
		.some((r) => r.trim() === OWNER);

function noOwnerLeft(): APIError {
	return new APIError("BAD_REQUEST", {
		message: "An organization needs at least one owner",
		code: "YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER",
	});
}

async function isLastOwner(member: MemberRef): Promise<boolean> {
	if (!hasOwnerRole(member.role)) return false;
	return (await countOrganizationOwners(member.organizationId)) <= 1;
}

export async function assertOwnerRemainsAfterRoleChange(input: {
	member: MemberRef;
	newRole: string | string[];
}): Promise<void> {
	if (hasOwnerRole(input.newRole)) return;
	if (await isLastOwner(input.member)) throw noOwnerLeft();
}

export async function assertOwnerRemainsAfterRemoval(input: {
	member: MemberRef;
}): Promise<void> {
	if (await isLastOwner(input.member)) throw noOwnerLeft();
}

export async function restoreOwnerIfNoneLeft(input: {
	member: MemberRef;
	previousRole: string;
}): Promise<void> {
	if (!hasOwnerRole(input.previousRole) || hasOwnerRole(input.member.role)) {
		return;
	}
	if ((await countOrganizationOwners(input.member.organizationId)) > 0) return;
	await adminSetOrganizationMemberRole({
		organizationId: input.member.organizationId,
		memberId: input.member.id,
		role: OWNER,
	});
	throw noOwnerLeft();
}
