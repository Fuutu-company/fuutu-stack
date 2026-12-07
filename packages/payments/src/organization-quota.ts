/**
 * How many more organizations a user may create — an abuse cap, not billing.
 * Counts owned orgs against the personal plan's `organizations` limit (via
 * `getUserEntitlement`). The authorize middleware enforces it; this read is for the UI.
 */

import { countOwnedOrganizationsForUser } from "@fuutu/db";
import type { LimitValue } from "./config";
import { getUserEntitlement } from "./entitlements";
import { checkLimit } from "./plan-resolver";

export type OrganizationQuota = {
	owned: number;
	/** `"unlimited"`, or `false` = no creation. */
	limit: LimitValue;
	canCreate: boolean;
};

export async function getOrganizationQuota(
	userId: string,
): Promise<OrganizationQuota> {
	const [entitlement, owned] = await Promise.all([
		getUserEntitlement(userId),
		countOwnedOrganizationsForUser(userId),
	]);
	const limit = entitlement.limits.organizations;
	return { owned, limit, canCreate: checkLimit(limit, owned).ok };
}
