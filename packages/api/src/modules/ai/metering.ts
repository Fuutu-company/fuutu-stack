import { checkCredits, consumeCredits, getMeter } from "@fuutu/credits";
import { createLogger } from "@fuutu/logs";
import { ensureCreditsBeforeConsume } from "@fuutu/payments";
import { paymentsConfig } from "@fuutu/payments/config";
import { ORPCError } from "@orpc/server";
import { requireOrganizationWhenForced } from "../../orpc/organization-required";

const log = createLogger({ scope: "ai-metering" });

/** The credit meter AI replies are billed on. */
export const AI_TOKENS_METER = "ai_tokens";

/** ceil(characters / 4): the provider streams raw text without usage data. */
export const CHARS_PER_TOKEN = 4;

export function estimateTokens(text: string): number {
	return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/** Who pays: the user, or the organization a conversation belongs to. */
export type AiCreditOwner = { userId: string } | { organizationId: string };

const ownerParams = (owner: AiCreditOwner) =>
	"organizationId" in owner
		? { userId: undefined, organizationId: owner.organizationId }
		: { userId: owner.userId, organizationId: undefined };

/** What `assertAiCredits` granted; pass it on to `recordAiUsage`. */
export type AiSpend = {
	allowOverage: boolean;
	unlimited?: boolean;
	/** Org owners: the acting member's share of a "perMember" meter. */
	memberIncluded?: number;
};

/**
 * Throws `PAYMENT_REQUIRED` when the owner cannot spend `promptTokens`; with `allowOverage` an active
 * paid plan may go past the balance. Docs: payments/credits
 */
export async function assertAiCredits(
	owner: AiCreditOwner,
	promptTokens: number,
	/** An org member's cap and share apply to them. */
	actorUserId?: string,
): Promise<AiSpend> {
	// Forced organizations mode: no personal spending, credits on or off.
	requireOrganizationWhenForced(
		"organizationId" in owner ? owner.organizationId : null,
	);
	if (!paymentsConfig.creditsEnabled) return { allowOverage: false };
	const { unlimited, overageEligible, memberIncluded } =
		await ensureCreditsBeforeConsume(owner, AI_TOKENS_METER);
	if (unlimited) return { allowOverage: false, unlimited: true };
	// Free plans and trials stop at their balance; overage needs a paid, non-trial plan.
	const allowOverage =
		overageEligible && getMeter(AI_TOKENS_METER)?.allowOverage === true;
	const required = Math.max(1, promptTokens);
	const { allowed, error, remaining } = await checkCredits({
		...ownerParams(owner),
		meterKey: AI_TOKENS_METER,
		amount: required,
		allowOverage,
		...(actorUserId && { actorUserId }),
		...(memberIncluded !== undefined && { memberIncluded }),
	});
	if (!allowed) {
		throw new ORPCError("PAYMENT_REQUIRED", {
			status: 402,
			message: "AI credits exhausted",
			data: {
				meterKey: AI_TOKENS_METER,
				// The member's cap or share — not the org's credits — is used up.
				...(error === "member_limit_exceeded" && { memberLimit: true }),
				// Credits can remain while one request needs more than that.
				required,
				remaining: Math.max(0, remaining),
			},
		});
	}
	return {
		allowOverage,
		...(memberIncluded !== undefined && { memberIncluded }),
	};
}

/**
 * Records a finished or partial reply once per `idempotencyKey`; `reportedTokens` replaces the estimate.
 * Never throws: the reply was already sent, so a failed consume is logged.
 */
export async function recordAiUsage(
	owner: AiCreditOwner,
	usage: {
		promptTokens: number;
		reply: string;
		idempotencyKey: string;
		reason: string;
		spend: AiSpend;
		reportedTokens?: number;
		surcharge?: number;
		/** `CreditEvent.actorUserId`. */
		actorUserId: string;
	},
): Promise<void> {
	if (!paymentsConfig.creditsEnabled) return;
	const amount =
		Math.max(
			1,
			usage.reportedTokens ?? usage.promptTokens + estimateTokens(usage.reply),
		) + Math.max(0, Math.round(usage.surcharge ?? 0));
	const consume = (tokens: number) =>
		consumeCredits({
			...ownerParams(owner),
			meterKey: AI_TOKENS_METER,
			amount: tokens,
			reason: usage.reason,
			idempotencyKey: usage.idempotencyKey,
			allowOverage: usage.spend.allowOverage,
			unlimited: usage.spend.unlimited === true,
			actorUserId: usage.actorUserId,
			...(usage.spend.memberIncluded !== undefined && {
				memberIncluded: usage.spend.memberIncluded,
			}),
		});
	try {
		const result = await consume(amount);
		if (!result.ok) {
			log.warn("AI usage exceeded the credit balance", {
				amount,
				remaining: result.remaining,
			});
			if (result.remaining > 0) await consume(result.remaining);
		}
	} catch (err) {
		log.error("Failed to record AI usage", { err, amount });
	}
}
