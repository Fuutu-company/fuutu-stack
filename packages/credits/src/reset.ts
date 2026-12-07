import { resetRecurringBalancesTx } from "@fuutu/db";
import { createLogger } from "@fuutu/logs";
import { z } from "zod";
import { getMeter } from "./meters";
import { ownerXorCheck } from "./owner";

const log = createLogger({ scope: "credits:reset" });

export const ResetRecurringCreditsSchema = ownerXorCheck(
	z.object({
		userId: z.string().optional(),
		organizationId: z.string().optional(),
		newPeriodEnd: z.date(),
		newGranted: z
			.record(z.string(), z.number().int().nonnegative().max(2_147_483_647))
			.optional(),
		meterKeys: z.array(z.string().min(1)).optional(),
	}),
);

/** Reset recurring balances for a new period; read and write share one transaction (no TOCTOU). */
export async function resetRecurringCredits(params: {
	userId?: string;
	organizationId?: string;
	newPeriodEnd: Date;
	newGranted?: Record<string, number>; // meterKey -> new amount (if plan changed)
	/** Default: every meter; with several plans, the ones the renewing subscription leads. */
	meterKeys?: string[];
}): Promise<void> {
	const { userId, organizationId, newPeriodEnd, newGranted, meterKeys } =
		ResetRecurringCreditsSchema.parse(params);

	for (const meterKey of Object.keys(newGranted ?? {})) {
		if (!getMeter(meterKey)) {
			throw new Error(`resetRecurringCredits: unknown meter key "${meterKey}"`);
		}
	}

	const balances = await resetRecurringBalancesTx({
		userId,
		organizationId,
		newPeriodEnd,
		newGranted,
		...(meterKeys && { meterKeys }),
	});

	for (const balance of balances) {
		log.info("reset recurring balance", {
			meterKey: balance.meterKey,
			newPeriodEnd,
			newAmount: newGranted?.[balance.meterKey],
		});
	}
}
