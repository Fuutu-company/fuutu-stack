import { grantRecurringCreditsTx, grantTopUpCreditsTx } from "@fuutu/db";
import { createLogger } from "@fuutu/logs";
import { z } from "zod";
import { getMeter } from "./meters";
import { ownerXorCheck } from "./owner";

const log = createLogger({ scope: "credits:grant" });

export const GrantRecurringCreditsSchema = ownerXorCheck(
	z.object({
		userId: z.string().optional(),
		organizationId: z.string().optional(),
		meterKey: z.string().min(1),
		amount: z.number().int().positive().max(2_147_483_647),
		periodEnd: z.date(),
		reason: z.string().min(1).max(100).optional(),
	}),
);

export const GrantTopUpCreditsSchema = ownerXorCheck(
	z.object({
		userId: z.string().optional(),
		organizationId: z.string().optional(),
		meterKey: z.string().min(1),
		amount: z.number().int().positive().max(2_147_483_647),
		expiresAt: z
			.date()
			.nullable()
			.optional()
			.refine((d) => d == null || d.getTime() > Date.now(), {
				message: "expiresAt must be in the future",
			}),
		purchaseId: z.string().min(1).nullable().optional(),
		priority: z
			.number()
			.int()
			.min(-2_147_483_648)
			.max(2_147_483_647)
			.optional(),
		reason: z.string().min(1).max(100).optional(),
	}),
);

/**
 * Grant recurring credits to a user or org (called on subscription activation/renewal).
 * Sets the recurringGranted and resets recurringConsumed to 0.
 * `reason` defaults to "subscription_grant"; any other reason marks a
 * manual grant that lazy plan grants never replace while its period runs.
 * For extra credits on top of the plan prefer `grantManualCredits`.
 */
export async function grantRecurringCredits(params: {
	userId?: string;
	organizationId?: string;
	meterKey: string;
	amount: number;
	periodEnd: Date;
	reason?: string;
}): Promise<void> {
	const { userId, organizationId, meterKey, amount, periodEnd, reason } =
		GrantRecurringCreditsSchema.parse(params);

	if (!getMeter(meterKey)) {
		throw new Error(`grantRecurringCredits: unknown meter key "${meterKey}"`);
	}

	await grantRecurringCreditsTx({
		userId,
		organizationId,
		meterKey,
		amount,
		periodEnd,
		...(reason !== undefined && { reason }),
	});

	log.info("granted recurring credits", {
		userId,
		organizationId,
		meterKey,
		amount,
		periodEnd,
	});
}

/**
 * Grant a one-time top-up package (called on one-time purchase completion).
 * Creates a CreditPackage row.
 */
export async function grantTopUpCredits(params: {
	userId?: string;
	organizationId?: string;
	meterKey: string;
	amount: number;
	expiresAt?: Date | null;
	purchaseId?: string | null;
	priority?: number;
	reason?: string;
}): Promise<void> {
	const {
		userId,
		organizationId,
		meterKey,
		amount,
		expiresAt,
		purchaseId,
		priority,
		reason,
	} = GrantTopUpCreditsSchema.parse(params);

	if (!getMeter(meterKey)) {
		throw new Error(`grantTopUpCredits: unknown meter key "${meterKey}"`);
	}

	await grantTopUpCreditsTx({
		userId,
		organizationId,
		meterKey,
		amount,
		expiresAt,
		purchaseId,
		priority,
		...(reason !== undefined && { reason }),
	});

	log.info("granted top-up credits", {
		userId,
		organizationId,
		meterKey,
		amount,
		expiresAt,
	});
}

/** `CreditEvent.reason` of an operator's manual grant (`grantManualCredits`). */
export const MANUAL_GRANT_REASON = "manual_grant";

/**
 * An operator's manual grant (support credit, goodwill): a separate
 * credit package on top of the plan's allowance — plan grants, renewals
 * and resets never replace or zero it. Spent after the recurring
 * allowance; `expiresAt` null = never expires.
 */
export async function grantManualCredits(params: {
	userId?: string;
	organizationId?: string;
	meterKey: string;
	amount: number;
	expiresAt?: Date | null;
}): Promise<void> {
	await grantTopUpCredits({ ...params, reason: MANUAL_GRANT_REASON });
}
