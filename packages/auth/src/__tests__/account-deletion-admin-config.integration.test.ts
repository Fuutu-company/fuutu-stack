/**
 * The `/admin/remove-user` guard must decide exactly as the admin plugin does (custom roles,
 * `adminUserIds`), or the plugin deletes a sole owner's sessions before refusing.
 */
import { db } from "@fuutu/db/internal/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDeletionFixtures, rejection } from "./deletion-fixtures";

const ids = vi.hoisted(() => {
	const prefix = `it_k1a_${globalThis.crypto.randomUUID().slice(0, 8)}`;
	return { prefix, rootAdmin: `${prefix}_root` };
});

vi.mock("../admin-options", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../admin-options")>();
	const { createAccessControl } = await import("better-auth/plugins/access");
	const { defaultRoles, defaultStatements } = await import(
		"better-auth/plugins/admin/access"
	);
	const ac = createAccessControl(defaultStatements);
	return {
		adminPluginOptions: {
			...actual.adminPluginOptions,
			ac,
			roles: {
				...defaultRoles,
				support: ac.newRole({ user: ["delete"], session: ["revoke"] }),
			},
			adminUserIds: [ids.rootAdmin],
		},
	};
});

// RUN_DB_TESTS is a test-flag exception to the no-process.env rule.
describe.skipIf(!process.env.RUN_DB_TESTS)(
	"account deletion guards with custom admin options (integration)",
	() => {
		type Auth = typeof import("../index")["auth"];
		let auth: Auth;
		const {
			addUncancellableSubscription,
			cleanup,
			createUser,
			expectIntact,
			makeSoleOwner,
		} = createDeletionFixtures(() => auth, ids.prefix);

		beforeAll(async () => {
			({ auth } = await import("../index"));
		});

		afterAll(cleanup);

		it("refuses a custom-role admin's remove of a sole owner and keeps the password and sessions", async () => {
			const support = await createUser({ role: "support" });
			const target = await createUser();
			await makeSoleOwner(target.id);

			const error = await rejection(
				auth.api.removeUser({
					body: { userId: target.id },
					headers: support.headers,
				}),
			);

			expect(error).toMatchObject({
				statusCode: 409,
				body: { code: "SOLE_ORGANIZATION_OWNER" },
			});
			await expectIntact(target);
		});

		it("refuses an adminUserIds admin's remove of a sole owner and keeps the password and sessions", async () => {
			const root = await createUser({ id: ids.rootAdmin, role: "user" });
			const target = await createUser();
			await makeSoleOwner(target.id);

			const error = await rejection(
				auth.api.removeUser({
					body: { userId: target.id },
					headers: root.headers,
				}),
			);

			expect(error).toMatchObject({
				statusCode: 409,
				body: { code: "SOLE_ORGANIZATION_OWNER" },
			});
			await expectIntact(target);
		});

		it("answers 502 for a custom-role admin when a subscription cannot be cancelled, user intact", async () => {
			const support = await createUser({ role: "support" });
			const target = await createUser();
			await addUncancellableSubscription(target.id);

			const error = await rejection(
				auth.api.removeUser({
					body: { userId: target.id },
					headers: support.headers,
				}),
			);

			expect(error).toMatchObject({
				statusCode: 502,
				body: { code: "SUBSCRIPTION_CANCELLATION_FAILED" },
			});
			await expectIntact(target);
		});

		it.each([
			["a padded role list the plugin does not parse", "user, admin"],
			["an unknown role", "auditor"],
		])(
			"triggers no cancel for %s — the plugin refuses with 403",
			async (_, role) => {
				const caller = await createUser({ role });
				const target = await createUser();
				await addUncancellableSubscription(target.id);

				const error = await rejection(
					auth.api.removeUser({
						body: { userId: target.id },
						headers: caller.headers,
					}),
				);

				// 403 from the admin plugin, not 502: no cancel was attempted.
				expect(error).toMatchObject({ statusCode: 403 });
				await expectIntact(target);
			},
		);

		it("still removes a user for a custom-role admin the guards let through", async () => {
			const support = await createUser({ role: "support" });
			const target = await createUser();

			await expect(
				auth.api.removeUser({
					body: { userId: target.id },
					headers: support.headers,
				}),
			).resolves.toMatchObject({ success: true });

			expect(await db.user.count({ where: { id: target.id } })).toBe(0);
		});
	},
);
