import { type ManualBillingNotice, sendManualBillingNotice } from "@fuutu/cron";
import type { PurchaseOwner } from "@fuutu/db";
import { createLogger } from "@fuutu/logs";

const log = createLogger({ scope: "api:admin-billing" });

/** Tells the owner about a manual billing change; never fails the request, the change is already done. */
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
