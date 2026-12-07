/**
 * Support actions on organizations (support is not a member). They run the same side effects as the
 * org plugin's hooks; permission checks and audit logging belong to the caller.
 */
import { config } from "@fuutu/config";
import {
	type AdminRemoveMemberResult,
	type AdminSetMemberRoleResult,
	type AdminTransferOwnershipResult,
	adminDeleteOrganization,
	adminExtendOrganizationInvitation,
	adminGetOrganizationInvitation,
	adminRemoveOrganizationMember,
	adminSetOrganizationMemberRole,
	adminTransferOrganizationOwnership,
	countOrganizationOwners,
	getOrganizationMemberForAdmin,
	type OrgMemberRole,
} from "@fuutu/db";
import { toOrgRole } from "@fuutu/rbac";
import { authConfig } from "./config";
import { revokeApiKeysOfRemovedMember } from "./hooks/member-api-keys";
import {
	cancelActiveSubscriptionsForOrganizationOrThrow,
	cancelActiveSubscriptionsForUserOrThrow,
	syncSeatsForOrganization,
} from "./hooks/payments-sync";
import { assertInviteSeatAvailable } from "./hooks/seat-limit";
import { sendOrganizationInvitationEmail } from "./lib/invitation-email";

type MemberRef = { organizationId: string; memberId: string };

/** Revokes the member's org API keys first (fail closed), then syncs seats. Never removes the last owner. */
export async function supportRemoveMember(
	input: MemberRef,
): Promise<AdminRemoveMemberResult> {
	const member = await getOrganizationMemberForAdmin(
		input.organizationId,
		input.memberId,
	);
	if (!member) return { status: "not_found" };
	// Checked before the keys go; the delete re-checks in its transaction.
	if (
		toOrgRole(member.role) === "owner" &&
		(await countOrganizationOwners(input.organizationId)) <= 1
	) {
		return { status: "last_owner" };
	}
	await revokeApiKeysOfRemovedMember(member);
	const result = await adminRemoveOrganizationMember(input);
	if (result.status === "removed") {
		await syncSeatsForOrganization(input.organizationId);
	}
	return result;
}

/** The organization keeps at least one owner. */
export function supportSetMemberRole(
	input: MemberRef & { role: OrgMemberRole },
): Promise<AdminSetMemberRoleResult> {
	return adminSetOrganizationMemberRole(input);
}

/** Every other owner becomes admin, in one transaction. */
export function supportTransferOwnership(
	input: MemberRef,
): Promise<AdminTransferOwnershipResult> {
	return adminTransferOrganizationOwnership(input);
}

/** Unlike the hook, a failed subscription cancel aborts (`SubscriptionCancellationError`). False when already gone. */
export async function supportDeleteOrganization(
	organizationId: string,
): Promise<boolean> {
	await cancelActiveSubscriptionsForOrganizationOrThrow(organizationId);
	return (await adminDeleteOrganization(organizationId)) > 0;
}

/** Throws `SubscriptionCancellationError` when any is still billing (Better Auth's delete hook only logs). */
export function supportCancelUserSubscriptions(userId: string): Promise<void> {
	return cancelActiveSubscriptionsForUserOrThrow(userId);
}

export type SupportResendInvitationResult =
	| { status: "not_found" }
	| { status: "not_pending" }
	| {
			status: "resent";
			/** False when the mail failed; the new expiry still holds. */
			emailSent: boolean;
			invitation: {
				id: string;
				email: string;
				role: string | null;
				status: string;
				expiresAt: Date;
			};
	  };

/**
 * Resends like Better Auth's `resend`, in the original inviter's name, never support's.
 * Reviving an expired invitation reserves a seat again, so the seat cap is checked.
 */
export async function supportResendInvitation(input: {
	organizationId: string;
	invitationId: string;
	now?: Date;
}): Promise<SupportResendInvitationResult> {
	const now = input.now ?? new Date();
	const invitation = await adminGetOrganizationInvitation(
		input.organizationId,
		input.invitationId,
	);
	if (!invitation) return { status: "not_found" };
	if (invitation.status !== "pending") return { status: "not_pending" };
	if (invitation.expiresAt <= now) {
		await assertInviteSeatAvailable(input.organizationId);
	}

	const expiresAt = new Date(
		now.getTime() + authConfig.organizations.invitationExpiresIn * 1000,
	);
	const updated = await adminExtendOrganizationInvitation({
		organizationId: input.organizationId,
		invitationId: invitation.id,
		expiresAt,
	});
	if (updated === 0) return { status: "not_pending" };

	const emailSent = await sendOrganizationInvitationEmail({
		email: invitation.email,
		invitationId: invitation.id,
		organizationName: invitation.organization.name,
		inviterName: invitation.inviter.name || config.app.name,
		locale: invitation.inviter.locale ?? undefined,
	});
	return {
		status: "resent",
		emailSent,
		invitation: {
			id: invitation.id,
			email: invitation.email,
			role: invitation.role,
			status: invitation.status,
			expiresAt,
		},
	};
}
