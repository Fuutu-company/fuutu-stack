import { paymentsConfig } from "@fuutu/payments/config";
import { type KnownPermission, PERMISSIONS } from "@fuutu/rbac";

type Can = (permission: KnownPermission) => boolean;

/**
 * Who manages an organization's credits: sees every member's credit events
 * and the org's pool. `ORG_SETTINGS.CREDITS` counts — the credits section
 * shows exactly that data.
 */
export function managesOrgCredits(can: Can): boolean {
	return (
		can(PERMISSIONS.CREDIT.UPDATE) || can(PERMISSIONS.ORG_SETTINGS.CREDITS)
	);
}

/**
 * Whether the caller sees the org's credit pool (granted, consumed, what
 * is left) — in `credits.balance`, `credits.members` and the dashboard.
 * Plain members only while `paymentsConfig.memberSeesPoolRemaining` is on.
 */
export function seesOrgCreditPool(can: Can): boolean {
	return managesOrgCredits(can) || paymentsConfig.memberSeesPoolRemaining;
}
