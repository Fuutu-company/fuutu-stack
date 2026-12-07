import {
	type getCreditPackageById,
	getOrganizationMemberRole,
	type PurchaseOwner,
} from "@fuutu/db";
import { ManualBillingError, type ManualPlan } from "@fuutu/payments";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { loadTargetOrganization } from "../organizations/shared";
import { adminIdSchema, assertNotSelf, loadTargetUser } from "../shared";

export const ownerSchema = z.union([
	z.object({ userId: adminIdSchema, organizationId: z.undefined().optional() }),
	z.object({ organizationId: adminIdSchema, userId: z.undefined().optional() }),
]);

export const customerNoteSchema = z.string().trim().max(500);

/** null = unlimited. */
export const endsAtSchema = z.coerce.date().nullable();

export async function loadTarget(input: {
	userId?: string;
	organizationId?: string;
}): Promise<PurchaseOwner> {
	if (input.organizationId) {
		const org = await loadTargetOrganization(input.organizationId);
		return { organizationId: org.id };
	}
	if (input.userId) {
		const user = await loadTargetUser(input.userId);
		return { userId: user.id };
	}
	throw new ORPCError("BAD_REQUEST", {
		message: "Choose a user or an organization",
	});
}

/** No self-dealing: an admin never assigns plans or credits to their own account or org. */
export async function assertNotOwnBilling(
	actorId: string,
	owner: PurchaseOwner,
): Promise<void> {
	if ("userId" in owner && owner.userId) {
		assertNotSelf(actorId, owner.userId, "You cannot bill your own account");
		return;
	}
	if ("organizationId" in owner && owner.organizationId) {
		const role = await getOrganizationMemberRole(owner.organizationId, actorId);
		if (role !== null) {
			throw new ORPCError("FORBIDDEN", {
				message: "You cannot bill an organization you belong to",
			});
		}
	}
}

/** Maps a refused manual billing change to an API error (the message is safe). */
export async function withManualBillingErrors<T>(
	run: () => Promise<T>,
): Promise<T> {
	try {
		return await run();
	} catch (err) {
		if (!(err instanceof ManualBillingError)) throw err;
		switch (err.code) {
			case "disabled":
			case "not_found":
				throw new ORPCError("NOT_FOUND", { message: err.message });
			case "already_assigned":
			case "ended":
				throw new ORPCError("CONFLICT", { message: err.message });
			default:
				throw new ORPCError("BAD_REQUEST", { message: err.message });
		}
	}
}

export function toAdminPlan(plan: ManualPlan) {
	return {
		purchaseId: plan.purchaseId,
		owner: plan.owner,
		planId: plan.planId,
		status: plan.status,
		endsAt: plan.endsAt?.toISOString() ?? null,
		active: plan.active,
		createdAt: plan.createdAt.toISOString(),
		assignedById: plan.metadata?.assignedById ?? null,
		reason: plan.metadata?.reason ?? null,
		customerNote: plan.metadata?.customerNote ?? null,
		lastChangedById: plan.metadata?.lastChangedById ?? null,
		lastChangedAt: plan.metadata?.lastChangedAt ?? null,
		lastReason: plan.metadata?.lastReason ?? null,
	};
}

export function auditTarget(owner: PurchaseOwner) {
	return "userId" in owner
		? { targetUserId: owner.userId }
		: { targetOrganizationId: owner.organizationId };
}

export const ownerParams = (owner: PurchaseOwner) =>
	"userId" in owner
		? { userId: owner.userId }
		: { organizationId: owner.organizationId };

type Package = NonNullable<Awaited<ReturnType<typeof getCreditPackageById>>>;

export function toAdminGrant(pkg: Package, now = new Date()) {
	const usable =
		pkg.revokedAt === null && (pkg.expiresAt === null || pkg.expiresAt > now);
	return {
		packageId: pkg.id,
		meterKey: pkg.meterKey,
		amount: pkg.amount,
		consumed: pkg.consumed,
		remaining: usable ? Math.max(0, pkg.amount - pkg.consumed) : 0,
		expiresAt: pkg.expiresAt?.toISOString() ?? null,
		revokedAt: pkg.revokedAt?.toISOString() ?? null,
		active: usable && pkg.consumed < pkg.amount,
		category: pkg.category,
		customerNote: pkg.customerNote,
		createdAt: pkg.createdAt.toISOString(),
	};
}
