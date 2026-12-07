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
 * Set the recurring grant and reset consumption (subscription activation/renewal).
 * A `reason` other than "subscription_grant" marks a manual grant lazy plan grants
 * never replace mid-period. For extras on top prefer `grantManualCredits`.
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

/** Add a one-time top-up package (one-time purchase completion). */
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

export const MANUAL_GRANT_REASON = "manual_grant";

/** The label in the credit history. */
export const MANUAL_GRANT_CATEGORIES = [
	"support",
	"goodwill",
	"refund",
	"promotion",
	"other",
] as const;

export type ManualGrantCategory = (typeof MANUAL_GRANT_CATEGORIES)[number];

/**
 * An operator's grant as a separate package on top of the plan: renewals and
 * resets never touch it. `expiresAt` null = until used. Returns the package id.
 */
export async function grantManualCredits(params: {
	userId?: string;
	organizationId?: string;
	meterKey: string;
	amount: number;
	expiresAt?: Date | null;
	/** Default "support". */
	category?: ManualGrantCategory;
	/** Shown to the customer in the credit history. */
	customerNote?: string | null;
	/** Ledger metadata. */
	grantedById?: string;
}): Promise<string> {
	const { userId, organizationId, meterKey, amount, expiresAt } =
		GrantTopUpCreditsSchema.parse(params);
	if (!getMeter(meterKey)) {
		throw new Error(`grantManualCredits: unknown meter key "${meterKey}"`);
	}
	const packageId = await grantTopUpCreditsTx({
		userId,
		organizationId,
		meterKey,
		amount,
		expiresAt,
		reason: MANUAL_GRANT_REASON,
		category: params.category ?? "support",
		customerNote: params.customerNote ?? null,
		...(params.grantedById && {
			metadata: { grantedById: params.grantedById },
		}),
	});
	if (!packageId) throw new Error("grantManualCredits: no package created");
	log.info("granted manual credits", {
		userId,
		organizationId,
		meterKey,
		amount,
		expiresAt,
	});
	return packageId;
}
