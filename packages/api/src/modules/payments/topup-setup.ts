import { CREDIT_METERS } from "@fuutu/credits";
import { createLogger } from "@fuutu/logs";
import { CREDIT_TOPUPS } from "@fuutu/payments";
import { getCreditTopupPriceId } from "@fuutu/payments/config.server";

const log = createLogger({ scope: "api:payments:topups" });

/**
 * Credit meters with no purchasable top-up package (none in
 * `CREDIT_TOPUPS`, or none with a price ID). Their cards show no "Buy more
 * credits" button. Operator information: only the system admin status
 * (`admin.system.status`) and the server log carry it — never a response
 * an end user receives.
 */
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

/** Log the meters without a purchasable top-up once per server process. */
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
