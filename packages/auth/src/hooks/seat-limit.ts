/**
 * Seat cap on every membership mutation via `organizationHooks`: the entitlement's `seatsTotal` unless
 * a seat gate returns another. Throws `APIError("PAYMENT_REQUIRED")` with `seatsTotal` and `upgradeUrl`.
 * Docs: organizations/seat-limits
 */
import {
	countOrganizationMembers,
	countPendingInvitations,
	getOrganizationById,
} from "@fuutu/db";
import { getOrgEntitlement, getSeatGate } from "@fuutu/payments";
import { getSeatUpgradeUrl } from "@fuutu/payments/config";
import { APIError } from "better-auth/api";

const SEAT_LIMIT_MESSAGE = "Organization seat limit reached";

async function assertWithinSeatLimit(
	organizationId: string,
	usedSeats: number,
	purpose: "member" | "invitation",
): Promise<void> {
	const { seatsTotal } = await getOrgEntitlement(organizationId);
	const gate = getSeatGate();
	const cap = gate
		? await gate(
				{ organizationId, usedSeats, seatsTotal, purpose },
				() => seatsTotal,
			)
		: seatsTotal;
	if (cap === null || usedSeats < cap) return;
	const org = await getOrganizationById(organizationId);
	throw new APIError("PAYMENT_REQUIRED", {
		message: SEAT_LIMIT_MESSAGE,
		seatsTotal: cap,
		upgradeUrl: getSeatUpgradeUrl(org?.slug ?? organizationId),
	});
}

/** Before a member row is added (direct add, invitation accept). */
export const assertSeatAvailable = async (
	organizationId: string,
): Promise<void> => {
	const members = await countOrganizationMembers(organizationId);
	await assertWithinSeatLimit(organizationId, members, "member");
};

/** Pending invitations reserve a seat, so they count toward the cap. */
export const assertInviteSeatAvailable = async (
	organizationId: string,
): Promise<void> => {
	const [members, pending] = await Promise.all([
		countOrganizationMembers(organizationId),
		countPendingInvitations(organizationId),
	]);
	await assertWithinSeatLimit(organizationId, members + pending, "invitation");
};
