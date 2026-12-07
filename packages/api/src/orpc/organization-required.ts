import { config } from "@fuutu/config";
import { ORPCError } from "@orpc/server";

export const ORGANIZATION_REQUIRED = "organization_required";

/** Forced organizations mode refuses personal actions; call it before anything is saved or billed. */
export function requireOrganizationWhenForced(
	organizationId: string | null | undefined,
): void {
	if (organizationId || config.features.organizationsMode !== "forced") return;
	throw new ORPCError("FORBIDDEN", {
		message: "This action requires an organization",
		data: { reason: ORGANIZATION_REQUIRED },
	});
}
