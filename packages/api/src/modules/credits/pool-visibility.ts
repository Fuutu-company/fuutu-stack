import { type KnownPermission, PERMISSIONS } from "@fuutu/rbac";

type Can = (permission: KnownPermission) => boolean;

/** Who manages an org's credits: sees every member's credit events and the pool (`ORG_SETTINGS.CREDITS` counts). */
export function managesOrgCredits(can: Can): boolean {
	return (
		can(PERMISSIONS.CREDIT.UPDATE) || can(PERMISSIONS.ORG_SETTINGS.CREDITS)
	);
}
