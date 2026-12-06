/**
 * Guards that run before Better Auth deletes a user or an organization
 * (`organizationHooks.beforeDeleteOrganization`). Both fail closed: a
 * subscription that is still billing aborts the delete, so no customer is
 * charged for an account or organization that no longer exists.
 *
 * User deletes: Better Auth's `internalAdapter.deleteUser` deletes the
 * sessions and credential accounts before the user row (and
 * `/admin/remove-user` the sessions before that), so a guard in
 * `databaseHooks.user.delete.before` alone refused the delete after the
 * user had lost every way to sign in (QA K1). The guards run before the
 * endpoint deletes anything; the database hook stays as a backstop.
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

/**
 * Users whose delete passed `beforeUserDelete` (time it passed). The
 * user-row database hook runs after Better Auth deleted the sessions and
 * credentials: it must not cancel a second time — a failing repeat call
 * would lock the user out again (QA K1). Same process: the request guard
 * and the database hook run in one request.
 */
const GUARD_TTL_MS = 60_000;
const guardedDeletes = new Map<string, number>();

/**
 * Refuses the sole owner of an organization (transfer ownership or delete
 * the organization first), then cancels the user's subscriptions. Runs
 * before Better Auth deletes anything: `deleteUser.beforeDelete`
 * (`/delete-user`, `/delete-user/callback`) and `hooks.before`
 * (`/admin/remove-user`, see `assertUserDeletionRequest`).
 */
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

/**
 * Backstop in `databaseHooks.user.delete.before`. Better Auth's
 * `internalAdapter.deleteUser` deletes the sessions and credential
 * accounts BEFORE this hook runs, so a refusal here no longer keeps the
 * user intact — the request guards above must have refused already. After
 * a request guard only ownership is re-checked (a race); a delete without
 * one (a path the kit does not guard) gets the full guard.
 */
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
 * `hooks.before`: runs before the endpoint deletes anything.
 * - `/delete-user`, `/delete-user/callback`: refuses a sole owner early
 *   (also before a confirmation mail goes out). Subscriptions are
 *   cancelled in `deleteUser.beforeDelete`, once Better Auth checked the
 *   password, token or fresh session — never for a request it refuses.
 * - `/admin/remove-user`: Better Auth has no `beforeDelete` there and
 *   deletes the sessions first, so the full guard runs here — only once
 *   `canRemoveUsers` (the admin plugin's own permission check, with the
 *   options Better Auth runs it with) has allowed the caller. Nothing runs
 *   for a caller the plugin will refuse.
 */
export async function assertUserDeletionRequest(input: {
	path: string | undefined;
	body: unknown;
	getSession: () => Promise<{ user: { id: string } } | null>;
	/** The admin plugin's `user: ["delete"]` answer for this caller. */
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
	// The endpoint refuses these itself — nothing may run for them.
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
