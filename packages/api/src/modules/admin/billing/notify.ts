import { type ManualBillingNotice, sendManualBillingNotice } from "@fuutu/cron";
import type { PurchaseOwner } from "@fuutu/db";
import { createLogger } from "@fuutu/logs";

const log = createLogger({ scope: "api:admin-billing" });

/**
 * Tell the owner about a manual billing change — after it succeeded, from
 * the API layer (payments stays free of notifications). In-app by
 * default (`paymentsConfig.manualBilling.notificationChannels`). Never
 * fails the request: the change is done and audited.
 */
export async function noticeOwner(
	owner: PurchaseOwner,
	notice: ManualBillingNotice,
): Promise<void> {
	try {
		await sendManualBillingNotice(owner, notice);
	} catch (err) {
		log.warn("manual billing notice failed", {
			kind: notice.kind,
			err: err instanceof Error ? err.message : String(err),
		});
	}
}
