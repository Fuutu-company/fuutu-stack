import {
	getMeter,
	grantManualCredits,
	MANUAL_GRANT_CATEGORIES,
	revokeManualCredits,
} from "@fuutu/credits";
import {
	getCreditBalance,
	getCreditPackageById,
	type PurchaseOwner,
} from "@fuutu/db";
import { ensureCreditsBeforeConsume } from "@fuutu/payments";
import { PERMISSIONS } from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { createRateLimitMiddleware } from "../../../../orpc/middleware/rate-limit";
import { systemAdminProcedure } from "../../../../orpc/procedures";
import { runAuditedAdminAction } from "../../audit";
import { adminIdSchema, reasonSchema } from "../../shared";
import { noticeOwner } from "../notify";
import {
	assertNotOwnBilling,
	auditTarget,
	customerNoteSchema,
	loadTarget,
	ownerParams,
	ownerSchema,
	toAdminGrant,
} from "../shared";

const MAX_CREDITS = 2_147_483_647;

const validitySchema = z.discriminatedUnion("kind", [
	/** Never expires — spent last. */
	z.object({ kind: z.literal("untilUsed") }),
	z.object({ kind: z.literal("untilDate"), date: z.coerce.date() }),
	/** Expires with the owner's current recurring period of the meter. */
	z.object({ kind: z.literal("untilPeriodEnd") }),
]);

/** The expiry a validity resolves to now. */
async function expiryOf(
	owner: PurchaseOwner,
	meterKey: string,
	validity: z.infer<typeof validitySchema>,
): Promise<Date | null> {
	const now = Date.now();
	switch (validity.kind) {
		case "untilUsed":
			return null;
		case "untilDate":
			if (validity.date.getTime() <= now) {
				throw new ORPCError("BAD_REQUEST", {
					message: "The date must be in the future",
				});
			}
			return validity.date;
		case "untilPeriodEnd": {
			// A due plan period first, so "this period" is the current one.
			await ensureCreditsBeforeConsume(owner, meterKey);
			const balance = await getCreditBalance({
				...ownerParams(owner),
				meterKey,
			});
			if (!balance || balance.recurringPeriodEnd.getTime() <= now) {
				throw new ORPCError("BAD_REQUEST", {
					message: "The owner has no running credit period for this meter",
				});
			}
			return balance.recurringPeriodEnd;
		}
	}
}

const grantInput = z.intersection(
	ownerSchema,
	z.object({
		meterKey: z.string().min(1).max(100),
		amount: z.number().int().positive().max(MAX_CREDITS),
		validity: validitySchema,
		category: z.enum(MANUAL_GRANT_CATEGORIES),
		reason: reasonSchema,
		customerNote: customerNoteSchema.optional(),
	}),
);

export const grantCreditsProcedure = systemAdminProcedure(
	PERMISSIONS.ADMIN_BILLING.CREATE,
)
	.use(createRateLimitMiddleware({ endpoint: "adminMutation" }))
	.route({
		method: "POST",
		path: "/admin/billing/credit-grants",
		tags: ["Admin"],
		summary: "Grant credits by hand",
		description:
			"Adds a credit package to a user or an organization on top of its plan — until used, until a date, or until the end of the current credit period. Spent after the plan's allowance. Audited with a reason; the owner is notified in-app. System admin only.",
	})
	.input(grantInput)
	.handler(async ({ input, context }) => {
		const owner = await loadTarget(input);
		await assertNotOwnBilling(context.user.id, owner);
		if (!getMeter(input.meterKey)) {
			throw new ORPCError("BAD_REQUEST", { message: "Unknown meter" });
		}
		const expiresAt = await expiryOf(owner, input.meterKey, input.validity);
		const packageId = await runAuditedAdminAction(
			context,
			{
				action: "admin.billing.credits_grant",
				...auditTarget(owner),
				reason: input.reason,
				billing: {
					kind: "credits_grant",
					packageId: null,
					meterKey: input.meterKey,
					amount: input.amount,
					validity: input.validity.kind,
					expiresAt: expiresAt?.toISOString() ?? null,
					category: input.category,
				},
			},
			() =>
				grantManualCredits({
					...ownerParams(owner),
					meterKey: input.meterKey,
					amount: input.amount,
					expiresAt,
					category: input.category,
					customerNote: input.customerNote ?? null,
					grantedById: context.user.id,
				}),
		);
		await noticeOwner(owner, {
			kind: "creditsGranted",
			meterKey: input.meterKey,
			amount: input.amount,
		});
		const pkg = await getCreditPackageById(packageId);
		return { grant: pkg ? toAdminGrant(pkg) : { packageId } };
	});

const revokeInput = z.object({
	packageId: adminIdSchema,
	reason: reasonSchema,
});

export const revokeCreditsProcedure = systemAdminProcedure(
	PERMISSIONS.ADMIN_BILLING.DELETE,
)
	.use(createRateLimitMiddleware({ endpoint: "adminMutation" }))
	.route({
		method: "DELETE",
		path: "/admin/billing/credit-grants/{packageId}",
		tags: ["Admin"],
		summary: "Take back unused manual credits",
		description:
			"Takes back what is left of a manual credit grant; what was spent stays spent. Purchased top-ups cannot be revoked here. Audited with a reason; the owner is notified in-app. System admin only.",
	})
	.input(revokeInput)
	.handler(async ({ input, context }) => {
		const pkg = await getCreditPackageById(input.packageId);
		const now = new Date();
		if (
			!pkg ||
			pkg.category === null ||
			pkg.purchaseId !== null ||
			pkg.revokedAt !== null ||
			(pkg.expiresAt !== null && pkg.expiresAt <= now)
		) {
			throw new ORPCError("NOT_FOUND", { message: "Credit grant not found" });
		}
		const owner: PurchaseOwner = pkg.organizationId
			? { organizationId: pkg.organizationId }
			: { userId: pkg.userId ?? "" };
		const result = await runAuditedAdminAction(
			context,
			{
				action: "admin.billing.credits_revoke",
				...auditTarget(owner),
				reason: input.reason,
				billing: {
					kind: "credits_revoke",
					packageId: pkg.id,
					meterKey: pkg.meterKey,
					amount: Math.max(0, pkg.amount - pkg.consumed),
					category: pkg.category,
				},
			},
			() =>
				revokeManualCredits({
					packageId: pkg.id,
					revokedById: context.user.id,
				}),
		);
		if (!result) {
			// Spent or revoked in the meantime.
			throw new ORPCError("CONFLICT", { message: "Nothing left to revoke" });
		}
		if (result.revoked > 0) {
			await noticeOwner(owner, {
				kind: "creditsRevoked",
				meterKey: result.meterKey,
				amount: result.revoked,
			});
		}
		return { revoked: result.revoked };
	});
