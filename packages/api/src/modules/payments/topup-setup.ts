import { CREDIT_METERS } from "@fuutu/credits";
import { createLogger } from "@fuutu/logs";
import { CREDIT_TOPUPS } from "@fuutu/payments";
import { getCreditTopupPriceId } from "@fuutu/payments/config.server";

const log = createLogger({ scope: "api:payments:topups" });

/** Meters without a purchasable top-up; operator information, never sent to end users. */
export function getMetersWithoutTopup(): string[] {
	const purchasable = new Set(
		CREDIT_TOPUPS.filter(
			(topup) => getCreditTopupPriceId(topup.id) !== undefined,
		).map((topup) => topup.meterKey),
	);
	return CREDIT_METERS.map((meter) => meter.key).filter(
		(key) => !purchasable.has(key),
	);
}

let warned = false;

/** Logs them once per process. */
export function warnMetersWithoutTopupOnce(): void {
	if (warned) return;
	warned = true;
	const meters = getMetersWithoutTopup();
	if (meters.length === 0) return;
	log.warn(
		"credit meters without a purchasable top-up package — their cards show no buy button. Add a package to CREDIT_TOPUPS (packages/payments/src/config.ts) and set its price ID env var (see .env.example).",
		{ meters },
	);
}
