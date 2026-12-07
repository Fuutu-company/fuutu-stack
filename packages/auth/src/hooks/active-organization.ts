/**
 * Better Auth keeps `activeOrganizationId` on the session only; these mirror org switches to the user
 * and restore the org on the next sign-in. Best-effort: never breaks sign-in or switching.
 */
import {
	getUserById,
	isOrganizationMember,
	setLastActiveOrganization,
} from "@fuutu/db";
import { createLogger } from "@fuutu/logs";

const log = createLogger({ scope: "auth" });

export async function persistActiveOrganizationChange(
	update: Record<string, unknown>,
	userId: string | undefined,
): Promise<void> {
	if (!userId || !("activeOrganizationId" in update)) return;
	const organizationId =
		typeof update.activeOrganizationId === "string"
			? update.activeOrganizationId
			: null;
	try {
		await setLastActiveOrganization(userId, organizationId);
	} catch (err) {
		log.warn("persist last active organization failed", { err: String(err) });
	}
}

export async function restoreActiveOrganization(session: {
	userId: string;
	activeOrganizationId?: unknown;
}): Promise<string | null> {
	if (typeof session.activeOrganizationId === "string") return null;
	try {
		const user = await getUserById(session.userId);
		const organizationId = user?.lastActiveOrganizationId;
		if (!organizationId) return null;
		return (await isOrganizationMember(session.userId, organizationId))
			? organizationId
			: null;
	} catch (err) {
		log.warn("restore last active organization failed", { err: String(err) });
		return null;
	}
}
