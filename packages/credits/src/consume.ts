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

/**
 * The member allocation an org-owned consume by `actorUserId` runs under;
 * undefined for personal owners, for consumes without an acting member
 * and for meters without member rules (pool without caps).
 */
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
	/**
	 * The caller's overage decision (e.g. the owner holds an active paid
	 * plan). Overage happens only when this AND `meter.allowOverage` are
	 * true. Default false.
	 */
	allowOverage?: boolean;
	/**
	 * The owner's plan grants this meter "unlimited" (decided by the
	 * caller, e.g. `ensurePlanCredits` in @fuutu/payments): the usage is
	 * recorded with `source: "unlimited"` and never blocked. Default false.
	 */
	unlimited?: boolean;
	/**
	 * The user who spent the credits — stored as `CreditEvent.actorUserId`
	 * so org admins can see usage per member. Pass the acting user on
	 * every consume, also on org-owned ones.
	 */
	actorUserId?: string;
	/**
	 * The acting member's share of the recurring credits on a
	 * `perMember` meter (`ensureCreditsBeforeConsume` in @fuutu/payments
	 * returns it). Ignored for pool meters and personal owners.
	 */
	memberIncluded?: number;
}

export interface ConsumeCreditsResult {
	ok: boolean;
	consumed: number;
	/** Not meaningful for `source: "unlimited"` (always 0). */
	remaining: number;
	source: "recurring" | "topup" | "overage" | "unlimited";
	/** `member_limit_exceeded`: the acting member's cap or share is used up. */
	error?: "credits_exceeded" | "member_limit_exceeded";
	deduplicated?: boolean;
}

/**
 * Consume credits from the balance.
 *
 * Consumption order:
 * 1. Recurring (monthly) balance — until exhausted
 * 2. Packages (top-ups, manual grants) — lowest `priority` first, then
 *    the one expiring soonest (never-expiring last), then the oldest
 * 3. Overage — only if meter.allowOverage and params.allowOverage are true
 * 4. If none of the above: return { ok: false, error: "credits_exceeded" }
 *
 * A recurring balance whose period has ended counts as 0. With
 * `params.unlimited` the usage is only recorded (`source: "unlimited"`).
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
			// Replay of an already-consumed request — nothing was consumed,
			// so log at debug to keep the info-level ledger clean.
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

/**
 * Check if credits can be consumed without actually consuming them.
 *
 * This is a best-effort check for UI/display purposes. The actual consumeCredits
 * function performs its own transactional validation, so a stale read here is not
 * a security issue — it may only show outdated information to the user.
 */
export async function checkCredits(
	params: z.infer<typeof CheckCreditsSchema>,
): Promise<{
	allowed: boolean;
	remaining: number;
	wouldUseTopup: boolean;
	/** Set when the member's cap or share — not the owner's credits — blocks. */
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
