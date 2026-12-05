import { APIError } from "better-auth/api";
import { beforeEach, describe, expect, it, vi } from "vitest";

const listSoleOwnedOrganizations = vi.fn();
const cancelUserOrThrow = vi.fn();
const cancelOrgOrThrow = vi.fn();

vi.mock("@fuutu/db", () => ({
	listSoleOwnedOrganizations: (...args: unknown[]) =>
		listSoleOwnedOrganizations(...args),
}));

vi.mock("../hooks/payments-sync", () => {
	class SubscriptionCancellationError extends Error {
		constructor() {
			super("Subscriptions could not be cancelled");
			this.name = "SubscriptionCancellationError";
		}
	}
	return {
		SubscriptionCancellationError,
		cancelActiveSubscriptionsForUserOrThrow: (...args: unknown[]) =>
			cancelUserOrThrow(...args),
		cancelActiveSubscriptionsForOrganizationOrThrow: (...args: unknown[]) =>
			cancelOrgOrThrow(...args),
	};
});

const {
	assertUserDeletionRequest,
	beforeOrganizationDelete,
	beforeUserDelete,
	beforeUserRowDelete,
} = await import("../hooks/account-deletion");
const { SubscriptionCancellationError } = await import(
	"../hooks/payments-sync"
);

beforeEach(() => {
	vi.clearAllMocks();
	listSoleOwnedOrganizations.mockResolvedValue([]);
	cancelUserOrThrow.mockResolvedValue(undefined);
	cancelOrgOrThrow.mockResolvedValue(undefined);
});

describe("beforeUserDelete", () => {
	it("refuses the sole owner of an organization and cancels nothing", async () => {
		listSoleOwnedOrganizations.mockResolvedValue([
			{ id: "org-1", name: "Acme", slug: "acme" },
		]);
		const error = await beforeUserDelete("user-1").catch((e: unknown) => e);
		expect(error).toBeInstanceOf(APIError);
		expect(error).toMatchObject({
			statusCode: 409,
			body: { code: "SOLE_ORGANIZATION_OWNER" },
		});
		expect(listSoleOwnedOrganizations).toHaveBeenCalledWith("user-1");
		expect(cancelUserOrThrow).not.toHaveBeenCalled();
	});

	it("aborts the delete when a subscription cannot be cancelled", async () => {
		cancelUserOrThrow.mockRejectedValue(new SubscriptionCancellationError());
		const error = await beforeUserDelete("user-1").catch((e: unknown) => e);
		expect(error).toBeInstanceOf(APIError);
		expect(error).toMatchObject({
			statusCode: 502,
			body: { code: "SUBSCRIPTION_CANCELLATION_FAILED" },
		});
	});

	it("lets the delete go ahead once every subscription is cancelled", async () => {
		await expect(beforeUserDelete("user-1")).resolves.toBeUndefined();
		expect(cancelUserOrThrow).toHaveBeenCalledWith("user-1");
	});

	it("rethrows unexpected errors", async () => {
		cancelUserOrThrow.mockRejectedValue(new Error("db down"));
		await expect(beforeUserDelete("user-1")).rejects.toThrow("db down");
	});
});

describe("beforeOrganizationDelete", () => {
	it("aborts the delete when a subscription cannot be cancelled", async () => {
		cancelOrgOrThrow.mockRejectedValue(new SubscriptionCancellationError());
		const error = await beforeOrganizationDelete("org-1").catch(
			(e: unknown) => e,
		);
		expect(error).toBeInstanceOf(APIError);
		expect(error).toMatchObject({ statusCode: 502 });
		expect(cancelOrgOrThrow).toHaveBeenCalledWith("org-1");
	});

	it("lets the delete go ahead once every subscription is cancelled", async () => {
		await expect(beforeOrganizationDelete("org-1")).resolves.toBeUndefined();
	});
});

/**
 * Regression (QA K1): Better Auth deletes sessions and credential accounts
 * before the user row, so the guards must run before the endpoint deletes
 * anything — `hooks.before` / `deleteUser.beforeDelete`, not only the
 * user-row database hook.
 */
describe("assertUserDeletionRequest", () => {
	const SOLE_OWNED = [{ id: "org-1", name: "Acme", slug: "acme" }];
	const session = (id: string, role = "user") => ({ user: { id, role } });

	it("refuses a sole owner's /delete-user before Better Auth runs", async () => {
		listSoleOwnedOrganizations.mockResolvedValue(SOLE_OWNED);
		const error = await assertUserDeletionRequest({
			path: "/delete-user",
			body: { password: "secret" },
			getSession: async () => session("user-1"),
		}).catch((e: unknown) => e);
		expect(error).toMatchObject({
			statusCode: 409,
			body: { code: "SOLE_ORGANIZATION_OWNER" },
		});
		expect(listSoleOwnedOrganizations).toHaveBeenCalledWith("user-1");
	});

	it("refuses a sole owner's /delete-user/callback before Better Auth runs", async () => {
		listSoleOwnedOrganizations.mockResolvedValue(SOLE_OWNED);
		await expect(
			assertUserDeletionRequest({
				path: "/delete-user/callback",
				body: undefined,
				getSession: async () => session("user-1"),
			}),
		).rejects.toMatchObject({ statusCode: 409 });
	});

	it("never cancels on a self-service request: the password is not checked yet", async () => {
		await assertUserDeletionRequest({
			path: "/delete-user",
			body: { password: "maybe-wrong" },
			getSession: async () => session("user-1"),
		});
		expect(cancelUserOrThrow).not.toHaveBeenCalled();
	});

	it("refuses a sole owner on /admin/remove-user", async () => {
		listSoleOwnedOrganizations.mockResolvedValue(SOLE_OWNED);
		await expect(
			assertUserDeletionRequest({
				path: "/admin/remove-user",
				body: { userId: "user-2" },
				getSession: async () => session("admin-1", "admin"),
			}),
		).rejects.toMatchObject({ statusCode: 409 });
		expect(listSoleOwnedOrganizations).toHaveBeenCalledWith("user-2");
		expect(cancelUserOrThrow).not.toHaveBeenCalled();
	});

	it("cancels the target's subscriptions before /admin/remove-user deletes, and fails closed", async () => {
		cancelUserOrThrow.mockRejectedValue(new SubscriptionCancellationError());
		await expect(
			assertUserDeletionRequest({
				path: "/admin/remove-user",
				body: { userId: "user-2" },
				getSession: async () => session("admin-1", "user,admin"),
			}),
		).rejects.toMatchObject({ statusCode: 502 });
		expect(cancelUserOrThrow).toHaveBeenCalledWith("user-2");
	});

	it.each([
		["no session", null],
		["a non-admin", session("user-1")],
		["an admin removing themselves", session("user-2", "admin")],
	])(
		"leaves /admin/remove-user by %s to Better Auth — no guard, no cancel",
		async (_, s) => {
			listSoleOwnedOrganizations.mockResolvedValue(SOLE_OWNED);
			await assertUserDeletionRequest({
				path: "/admin/remove-user",
				body: { userId: "user-2" },
				getSession: async () => s,
			});
			expect(listSoleOwnedOrganizations).not.toHaveBeenCalled();
			expect(cancelUserOrThrow).not.toHaveBeenCalled();
		},
	);

	it("ignores other paths", async () => {
		listSoleOwnedOrganizations.mockResolvedValue(SOLE_OWNED);
		await assertUserDeletionRequest({
			path: "/update-user",
			body: {},
			getSession: async () => session("user-1"),
		});
		expect(listSoleOwnedOrganizations).not.toHaveBeenCalled();
	});
});

describe("beforeUserRowDelete (database-hook backstop)", () => {
	it("runs the full guard when no request guard ran", async () => {
		await beforeUserRowDelete("user-9", 1_000);
		expect(listSoleOwnedOrganizations).toHaveBeenCalledWith("user-9");
		expect(cancelUserOrThrow).toHaveBeenCalledWith("user-9");
	});

	it("does not cancel a second time right after the request guard", async () => {
		await beforeUserDelete("user-3", 1_000);
		cancelUserOrThrow.mockClear();
		listSoleOwnedOrganizations.mockClear();
		await beforeUserRowDelete("user-3", 2_000);
		// Re-checks ownership (a race), but a second provider call could
		// fail after Better Auth already deleted the credentials.
		expect(listSoleOwnedOrganizations).toHaveBeenCalledWith("user-3");
		expect(cancelUserOrThrow).not.toHaveBeenCalled();
	});

	it("runs the full guard again once the request guard is stale", async () => {
		await beforeUserDelete("user-4", 1_000);
		cancelUserOrThrow.mockClear();
		await beforeUserRowDelete("user-4", 1_000 + 10 * 60_000);
		expect(cancelUserOrThrow).toHaveBeenCalledWith("user-4");
	});

	it("uses a request guard only once", async () => {
		await beforeUserDelete("user-5", 1_000);
		await beforeUserRowDelete("user-5", 1_500);
		cancelUserOrThrow.mockClear();
		await beforeUserRowDelete("user-5", 1_600);
		expect(cancelUserOrThrow).toHaveBeenCalledWith("user-5");
	});

	it("does not trust a request guard that failed", async () => {
		cancelUserOrThrow.mockRejectedValueOnce(
			new SubscriptionCancellationError(),
		);
		await beforeUserDelete("user-6", 1_000).catch(() => undefined);
		cancelUserOrThrow.mockClear();
		await beforeUserRowDelete("user-6", 1_500);
		expect(cancelUserOrThrow).toHaveBeenCalledWith("user-6");
	});
});
