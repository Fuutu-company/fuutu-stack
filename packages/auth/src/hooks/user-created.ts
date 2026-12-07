/**
 * Emits `user.created` on the first org membership (webhooks are org-scoped, so none exist at sign-up).
 * A DB flag lets exactly one of the two join hooks dispatch; a failure releases it for a later retry.
 */
import { claimUserCreatedEvent, resetUserCreatedEvent } from "@fuutu/db";
import { createLogger } from "@fuutu/logs";

const log = createLogger({ scope: "auth" });

export async function emitUserCreatedOnFirstMembership(
	userId: string,
	organizationId: string,
): Promise<void> {
	let claimed = false;
	try {
		claimed = await claimUserCreatedEvent(userId);
		if (!claimed) return;
		const { dispatchEvent } = await import("@fuutu/webhooks");
		await dispatchEvent({
			event: "user.created",
			organizationId,
			payload: { userId, organizationId },
		});
	} catch (err) {
		log.error("user.created webhook dispatch failed", { err: String(err) });
		// A failed claim must not clobber a flag set by an earlier dispatch.
		if (!claimed) return;
		try {
			await resetUserCreatedEvent(userId);
		} catch (resetErr) {
			log.error("user.created flag reset failed", { err: String(resetErr) });
		}
	}
}
