import { config } from "@fuutu/config";
import { ORPCError } from "@orpc/server";

/** `data.reason` of the FORBIDDEN `requireOrganizationWhenForced` throws. */
export const ORGANIZATION_REQUIRED = "organization_required";

/**
 * Forced organizations mode is org-only — no personal workspace: personal
 * chats, personal AI calls and personal credit spending are refused
 * (FORBIDDEN, `data.reason: "organization_required"`). Call it with the
 * organization the action runs in (none = personal) before anything is
 * saved, sent to a provider or billed. No-op in "on" and "off" modes.
 */
export function requireOrganizationWhenForced(
	organizationId: string | null | undefined,
): void {
	if (organizationId || config.features.organizationsMode !== "forced") return;
	throw new ORPCError("FORBIDDEN", {
		message: "This action requires an organization",
		data: { reason: ORGANIZATION_REQUIRED },
	});
}
