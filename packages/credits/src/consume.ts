import {
	consumeCreditsTx,
	getActiveCreditPackages,
	getCreditBalance as getBalance,
	getMemberLimits,
	type MemberAllocation,
} from "@fuutu/db";
import { createLogger } from "@fuutu/logs";
import { z } from "zod";
import { recurringRemainingOf } from "./balance";
import { type CreditMeter, getMeter, meterOrganizationConfig } from "./meters";
import { ownerXorCheck } from "./owner";

const log = createLogger({ scope: "credits" });

/** Undefined for personal owners, no acting member, or meters without member rules. */
function memberAllocationFor(
	meter: CreditMeter,
	params: {
		organizationId?: string;
		actorUserId?: string;
		memberIncluded?: number;
	},
): MemberAllocation | undefined {
	if (!params.organizationId || !params.actorUserId) return undefined;
	const config = meterOrganizationConfig(meter);
	if (config.allocation === "pool" && !config.memberCaps) return undefined;
	return {
		userId: params.actorUserId,
		allocation: config.allocation,
		beyondIncluded: config.beyondIncluded,
		included:
			config.allocation === "perMember"
				? Math.max(0, Math.floor(params.memberIncluded ?? 0))
				: 0,
		caps: config.memberCaps,
	};
}

/** Overage needs both the meter's and the caller's consent. */
function overageAllowed(
	meter: CreditMeter,
	callerAllows: boolean | undefined,
): boolean {
	return meter.allowOverage === true && callerAllows === true;
}

export const ConsumeCreditsSchema = ownerXorCheck(
	z.object({
		userId: z.string().optional(),
		organizationId: z.string().optional(),
		meterKey: z.string().min(1),
		amount: z.number().int().positive().max(2_147_483_647),
		reason: z.string(),
		metadata: z.record(z.string(), z.unknown()).optional(),
		idempotencyKey: z.string().min(1).max(255).optional(),
		allowOverage: z.boolean().optional(),
		unlimited: z.boolean().optional(),
		actorUserId: z.string().min(1).optional(),
		memberIncluded: z.number().int().nonnegative().optional(),
	}),
);

export interface ConsumeCreditsParams {
	userId?: string;
	organizationId?: string;
	meterKey: string;
	amount: number;
	reason: string;
	metadata?: Record<string, unknown>;
	idempotencyKey?: string;
	/** Caller's overage decision; also needs `meter.allowOverage`. Default false. */
	allowOverage?: boolean;
	/** The plan grants this meter "unlimited": usage is recorded, never blocked. Default false. */
	unlimited?: boolean;
	/** Stored as `CreditEvent.actorUserId` for per-member usage; pass it on every consume. */
	actorUserId?: string;
	/** The member's share on a `perMember` meter (from `ensureCreditsBeforeConsume`). */
	memberIncluded?: number;
}

export interface ConsumeCreditsResult {
	ok: boolean;
	consumed: number;
	/** Always 0 for `source: "unlimited"`. */
	remaining: number;
	source: "recurring" | "topup" | "overage" | "unlimited";
	/** `member_limit_exceeded`: the acting member's cap or share is used up. */
	error?: "credits_exceeded" | "member_limit_exceeded";
	deduplicated?: boolean;
}

/**
 * Consume credits: recurring balance first (an ended period counts as 0), then
 * packages (lowest `priority`, soonest expiring, oldest), then overage if allowed.
 */
export async function consumeCredits(
	params: ConsumeCreditsParams,
): Promise<ConsumeCreditsResult> {
	const {
		userId,
		organizationId,
		meterKey,
		amount,
		reason,
		metadata,
		idempotencyKey,
		allowOverage,
		unlimited,
		actorUserId,
		memberIncluded,
	} = ConsumeCreditsSchema.parse(params);

	const meter = getMeter(meterKey);
	if (!meter) {
		throw new Error(`consumeCredits: unknown meter key "${meterKey}"`);
	}

	const result = await consumeCreditsTx({
		userId,
		organizationId,
		meterKey,
		amount,
		reason,
		metadata,
		idempotencyKey,
		allowOverage: overageAllowed(meter, allowOverage),
		unlimited: unlimited === true,
		...(actorUserId !== undefined && { actorUserId }),
		member: memberAllocationFor(meter, {
			organizationId,
			actorUserId,
			memberIncluded,
		}),
	});

	if (result.ok) {
		if (result.deduplicated) {
			// A replay consumed nothing: debug, to keep the info-level ledger clean.
			log.debug("deduplicated credit consume replay", {
				meterKey,
				amount,
				idempotencyKey,
			});
		} else {
			log.info("consumed credits", {
				meterKey,
				amount,
				source: result.source,
				remaining: result.remaining,
			});
		}
	} else {
		log.warn("credits exceeded", {
			meterKey,
			requested: amount,
			consumed: result.consumed,
			remaining: result.remaining,
		});
	}

	return result;
}

export const CheckCreditsSchema = ownerXorCheck(
	z.object({
		userId: z.string().optional(),
		organizationId: z.string().optional(),
		meterKey: z.string().min(1),
		amount: z.number().int().positive().max(2_147_483_647),
		allowOverage: z.boolean().optional(),
		/** The acting member of an org-owned check (caps, perMember share). */
		actorUserId: z.string().min(1).optional(),
		memberIncluded: z.number().int().nonnegative().optional(),
	}),
);

/** Best-effort check for display; `consumeCredits` re-validates in its transaction. */
export async function checkCredits(
	params: z.infer<typeof CheckCreditsSchema>,
): Promise<{
	allowed: boolean;
	remaining: number;
	wouldUseTopup: boolean;
	/** Set when the member's cap or share blocks, not the owner's credits. */
	error?: "member_limit_exceeded";
}> {
	const {
		userId,
		organizationId,
		meterKey,
		amount,
		allowOverage,
		actorUserId,
		memberIncluded,
	} = CheckCreditsSchema.parse(params);
	const meter = getMeter(meterKey);
	if (!meter) throw new Error(`checkCredits: unknown meter key "${meterKey}"`);

	const balance = await getBalance({ userId, organizationId, meterKey });
	let recurringRemaining = recurringRemainingOf(balance);
	const member = memberAllocationFor(meter, {
		organizationId,
		actorUserId,
		memberIncluded,
	});
	let hardLimit = Number.POSITIVE_INFINITY;
	if (member && organizationId && balance) {
		const limits = await getMemberLimits({
			organizationId,
			meterKey,
			periodEnd: balance.recurringPeriodEnd,
			allocation: member,
		});
		recurringRemaining = Math.min(recurringRemaining, limits.recurringLimit);
		hardLimit = limits.hardLimit;
	}
	const packages = await getActiveCreditPackages({
		userId,
		organizationId,
		meterKey,
	});
	const topupRemaining = packages.reduce(
		(sum: number, p) => sum + (p.amount - p.consumed),
		0,
	);
	const totalRemaining = recurringRemaining + topupRemaining;
	if (amount > hardLimit) {
		return {
			allowed: false,
			remaining: Math.min(hardLimit, totalRemaining),
			wouldUseTopup: false,
			error: "member_limit_exceeded",
		};
	}

	if (totalRemaining >= amount) {
		return {
			allowed: true,
			remaining: totalRemaining - amount,
			wouldUseTopup: recurringRemaining < amount,
		};
	}
	if (overageAllowed(meter, allowOverage)) {
		return {
			allowed: true,
			remaining: totalRemaining - amount,
			wouldUseTopup: recurringRemaining < amount,
		};
	}
	return { allowed: false, remaining: totalRemaining, wouldUseTopup: false };
}
