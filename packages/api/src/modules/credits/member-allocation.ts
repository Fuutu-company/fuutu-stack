import { getMeter, meterOrganizationConfig } from "@fuutu/credits";
import { getCreditBalance } from "@fuutu/db";
import { ensureCreditsBeforeConsume } from "@fuutu/payments";
import { ORPCError } from "@orpc/server";

/**
 * An org meter's allocation for the member usage routes: the meter's
 * organization config, the default member share and the current period
 * (the org balance's — a due plan period is granted first).
 */
export async function loadOrgMeterAllocation(
	organizationId: string,
	meterKey: string,
) {
	const meter = getMeter(meterKey);
	if (!meter) throw new ORPCError("NOT_FOUND", { message: "Unknown meter" });
	const config = meterOrganizationConfig(meter);
	const { unlimited, memberIncluded } = await ensureCreditsBeforeConsume(
		{ organizationId },
		meterKey,
	);
	const balance = await getCreditBalance({ organizationId, meterKey });
	return {
		meter,
		config,
		unlimited,
		defaultIncluded:
			config.allocation === "perMember" ? (memberIncluded ?? 0) : 0,
		periodEnd: balance?.recurringPeriodEnd ?? null,
		pool: balance
			? {
					granted: balance.recurringGranted,
					consumed: balance.recurringConsumed,
				}
			: null,
	};
}
