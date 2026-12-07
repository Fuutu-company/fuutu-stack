/**
 * Delete guards fail closed: a still-billing subscription aborts the delete. Better Auth deletes
 * sessions and credentials before the user row, so the guards run before the endpoint deletes
 * anything; the database hook is only a backstop.
 */
import { listSoleOwnedOrganizations } from "@fuutu/db";
import { APIError } from "better-auth/api";
import {
	cancelActiveSubscriptionsForOrganizationOrThrow,
	cancelActiveSubscriptionsForUserOrThrow,
	SubscriptionCancellationError,
} from "./payments-sync";

function cancellationFailed(): APIError {
	return new APIError("BAD_GATEWAY", {
		message:
			"Subscriptions could not be cancelled at the payment provider. Nothing was deleted.",
		code: "SUBSCRIPTION_CANCELLATION_FAILED",
	});
}

async function failClosed(cancel: () => Promise<void>): Promise<void> {
	try {
		await cancel();
	} catch (err) {
		if (err instanceof SubscriptionCancellationError) {
			throw cancellationFailed();
		}
		throw err;
	}
}

async function assertNotSoleOwner(userId: string): Promise<void> {
	const soleOwned = await listSoleOwnedOrganizations(userId);
	if (soleOwned.length > 0) {
		throw new APIError("CONFLICT", {
			message:
				"You are the only owner of an organization. Transfer ownership or delete the organization first.",
			code: "SOLE_ORGANIZATION_OWNER",
		});
	}
}

// The row hook runs after sessions are gone and must not cancel again: a failing repeat would lock the user out.
const GUARD_TTL_MS = 60_000;
const guardedDeletes = new Map<string, number>();

/** Refuses a sole owner, then cancels the user's subscriptions, before Better Auth deletes anything. */
export async function beforeUserDelete(
	userId: string,
	now = Date.now(),
): Promise<void> {
	await assertNotSoleOwner(userId);
	await failClosed(() => cancelActiveSubscriptionsForUserOrThrow(userId));
	for (const [id, at] of guardedDeletes) {
		if (now - at >= GUARD_TTL_MS) guardedDeletes.delete(id);
	}
	guardedDeletes.set(userId, now);
}

/** Backstop: a refusal here no longer keeps the user intact; after a request guard only ownership is re-checked. */
export async function beforeUserRowDelete(
	userId: string,
	now = Date.now(),
): Promise<void> {
	const guardedAt = guardedDeletes.get(userId);
	guardedDeletes.delete(userId);
	if (guardedAt !== undefined && now - guardedAt < GUARD_TTL_MS) {
		await assertNotSoleOwner(userId);
		return;
	}
	await beforeUserDelete(userId, now);
	guardedDeletes.delete(userId);
}

/**
 * `hooks.before`. `/delete-user`: refuses a sole owner early; cancellation waits for Better Auth's own checks.
 * `/admin/remove-user` has no `beforeDelete`, so the full guard runs here, only for a caller the plugin allows.
 */
export async function assertUserDeletionRequest(input: {
	path: string | undefined;
	body: unknown;
	getSession: () => Promise<{ user: { id: string } } | null>;
	canRemoveUsers: (callerId: string) => Promise<boolean>;
}): Promise<void> {
	if (input.path === "/delete-user" || input.path === "/delete-user/callback") {
		const session = await input.getSession();
		if (session) await assertNotSoleOwner(session.user.id);
		return;
	}
	if (input.path !== "/admin/remove-user") return;
	const targetId = (input.body as { userId?: unknown } | undefined)?.userId;
	if (typeof targetId !== "string" || !targetId) return;
	const session = await input.getSession();
	// The endpoint refuses these itself; nothing may run for them.
	if (!session || session.user.id === targetId) return;
	if (!(await input.canRemoveUsers(session.user.id))) return;
	await beforeUserDelete(targetId);
}

/** Cancels the organization's subscriptions; a failure aborts the delete. */
export async function beforeOrganizationDelete(
	organizationId: string,
): Promise<void> {
	await failClosed(() =>
		cancelActiveSubscriptionsForOrganizationOrThrow(organizationId),
	);
}
