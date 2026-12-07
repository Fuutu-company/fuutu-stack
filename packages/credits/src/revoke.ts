import {
	revokeCreditPackageForPurchaseTx,
	revokeManualCreditPackageTx,
	revokeRecurringBalancesTx,
} from "@fuutu/db";
import { createLogger } from "@fuutu/logs";
import { z } from "zod";
import { ownerXorCheck } from "./owner";

const log = createLogger({ scope: "credits:revoke" });

export const RevokeRecurringCreditsSchema = ownerXorCheck(
	z.object({
		userId: z.string().optional(),
		organizationId: z.string().optional(),
		reason: z.string().min(1),
	}),
);

/** Revoke unused recurring credits (refund, dispute, unpaid trial end). Idempotent. */
export async function revokeRecurringCredits(params: {
	userId?: string;
	organizationId?: string;
	reason: string;
}): Promise<void> {
	const { userId, organizationId, reason } =
		RevokeRecurringCreditsSchema.parse(params);
	const revoked = await revokeRecurringBalancesTx({
		userId,
		organizationId,
		reason,
	});
	log.info("revoked recurring credits", {
		userId,
		organizationId,
		reason,
		balances: revoked,
	});
}

/** Revoke the unused rest of the purchase's top-up package. `false` when none or already gone. Idempotent. */
export async function revokeTopUpCredits(params: {
	purchaseId: string;
	reason: string;
}): Promise<boolean> {
	const revoked = await revokeCreditPackageForPurchaseTx(
		params.purchaseId,
		params.reason,
	);
	if (revoked) {
		log.info("revoked top-up credits", params);
	}
	return revoked;
}

export const MANUAL_REVOKE_REASON = "manual_revoke";

/** Take back the unused rest of a manual grant; `null` when not one or already gone. */
export async function revokeManualCredits(params: {
	packageId: string;
	revokedById?: string;
}): Promise<Awaited<ReturnType<typeof revokeManualCreditPackageTx>>> {
	const result = await revokeManualCreditPackageTx({
		packageId: params.packageId,
		reason: MANUAL_REVOKE_REASON,
		...(params.revokedById && {
			metadata: { revokedById: params.revokedById },
		}),
	});
	if (result) log.info("revoked manual credits", result);
	return result;
}
