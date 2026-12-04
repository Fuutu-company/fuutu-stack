/**
 * How many more organizations a user may create — the per-user abuse cap.
 *
 * Every organization carries its own billing and starts on `free`; this
 * cap only limits how many orgs one account can spin up. It counts the
 * orgs the user OWNS (joined orgs never count) against the user's
 * personal plan `LIMITS.<plan>.organizations`, resolved through
 * `getUserEntitlement` — so a registered `user` entitlement resolver
 * (e.g. an admin-assigned personal plan) raises it too. Server-only.
 *
 * `organizations.create` enforces the same numbers in the authorize
 * middleware; this read lets the UI show the cap before submit.
 */

import { countOwnedOrganizationsForUser } from "@fuutu/db";
import type { LimitValue } from "./config";
import { getUserEntitlement } from "./entitlements";
import { checkLimit } from "./plan-resolver";

export type OrganizationQuota = {
	/** Orgs the user owns now. */
	owned: number;
	/** The personal plan's cap — `"unlimited"`, or `false` = no creation. */
	limit: LimitValue;
	/** True when one more org fits under the cap. */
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
