/**
 * Regression (QA K1): a delete that the account-deletion guards refuse
 * must leave the user fully intact. Better Auth's
 * `internalAdapter.deleteUser` deletes the sessions and the credential
 * accounts before the user row, so a guard that only runs in
 * `databaseHooks.user.delete.before` answered 409 / 502 after the user had
 * already lost the password and every session — locked out.
 *
 * Real Better Auth against the slot database (`pnpm -F @fuutu/auth
 * test:integration`); users are written straight to the database so sign-up
 * side effects (welcome mail, payment customer) never reach a provider.
 */
import { randomUUID } from "node:crypto";
import { db } from "@fuutu/db/internal/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// process.env.RUN_DB_TESTS is a deliberate test-flag exception to the
// no-process.env rule (as in packages/db).
describe.skipIf(!process.env.RUN_DB_TESTS)(
	"account deletion guards (integration)",
	() => {
		const runId = randomUUID().slice(0, 8);
		const idPrefix = `it_k1_${runId}`;
		const PASSWORD = "Integration!Pass-2345";
		/** A provider no kit build resolves: its cancel always fails. */
		const UNKNOWN_PROVIDER = "it-unknown-provider";

		type Auth = typeof import("../index")["auth"];
		let auth: Auth;
		let counter = 0;

		beforeAll(async () => {
			({ auth } = await import("../index"));
		});

		afterAll(async () => {
			await db.organization.deleteMany({
				where: { id: { startsWith: idPrefix } },
			});
			await db.user.deleteMany({ where: { id: { startsWith: idPrefix } } });
		});

		async function createUser(options: { role?: string } = {}) {
			counter += 1;
			const id = `${idPrefix}_u${counter}`;
			const email = `${id}@example.com`;
			const ctx = await auth.$context;
			await db.user.create({
				data: {
					id,
					name: `K1 ${counter}`,
					email,
					emailVerified: true,
					onboardingComplete: true,
					role: options.role ?? "user",
				},
			});
			await db.account.create({
				data: {
					id: `${id}_acc`,
					accountId: id,
					providerId: "credential",
					userId: id,
					password: await ctx.password.hash(PASSWORD),
				},
			});
			return { id, email, headers: await signIn(email) };
		}

		async function signIn(email: string): Promise<Headers> {
			const { headers } = await auth.api.signInEmail({
				body: { email, password: PASSWORD },
				returnHeaders: true,
			});
			const cookie = headers
				.getSetCookie()
				.map((c) => c.split(";")[0])
				.join("; ");
			return new Headers({ cookie });
		}

		async function makeSoleOwner(userId: string) {
			counter += 1;
			const organizationId = `${idPrefix}_o${counter}`;
			await db.organization.create({
				data: {
					id: organizationId,
					name: `K1 Org ${counter}`,
					slug: organizationId.replaceAll("_", "-"),
					createdAt: new Date(),
				},
			});
			await db.member.create({
				data: {
					id: `${organizationId}_m`,
					organizationId,
					userId,
					role: "owner",
					createdAt: new Date(),
				},
			});
		}

		async function addUncancellableSubscription(userId: string) {
			counter += 1;
			await db.purchase.create({
				data: {
					type: "SUBSCRIPTION",
					status: "ACTIVE",
					provider: UNKNOWN_PROVIDER,
					priceId: "it-price",
					subscriptionId: `${idPrefix}_sub${counter}`,
					userId,
				},
			});
		}

		/** Sessions and credentials untouched, the password still signs in. */
		async function expectIntact(user: {
			id: string;
			email: string;
			headers: Headers;
		}) {
			expect(await db.user.count({ where: { id: user.id } })).toBe(1);
			expect(
				await db.account.count({
					where: { userId: user.id, providerId: "credential" },
				}),
			).toBe(1);
			const session = await auth.api.getSession({
				headers: user.headers,
				query: { disableCookieCache: true },
			});
			expect(session?.user.id).toBe(user.id);
			await expect(signIn(user.email)).resolves.toBeInstanceOf(Headers);
		}

		async function rejection(promise: Promise<unknown>) {
			return promise.then(
				() => {
					throw new Error("expected the call to be refused");
				},
				(error: unknown) => error,
			);
		}

		describe("self-service /delete-user", () => {
			it("refuses a sole owner with 409 and keeps the password and sessions", async () => {
				const user = await createUser();
				await makeSoleOwner(user.id);

				const error = await rejection(
					auth.api.deleteUser({
						body: { password: PASSWORD },
						headers: user.headers,
					}),
				);

				expect(error).toMatchObject({
					statusCode: 409,
					body: { code: "SOLE_ORGANIZATION_OWNER" },
				});
				await expectIntact(user);
			});

			it("answers 502 and keeps the user intact when a subscription cannot be cancelled", async () => {
				const user = await createUser();
				await addUncancellableSubscription(user.id);

				const error = await rejection(
					auth.api.deleteUser({
						body: { password: PASSWORD },
						headers: user.headers,
					}),
				);

				expect(error).toMatchObject({
					statusCode: 502,
					body: { code: "SUBSCRIPTION_CANCELLATION_FAILED" },
				});
				await expectIntact(user);
			});

			it("checks the password before it touches a subscription", async () => {
				const user = await createUser();
				await addUncancellableSubscription(user.id);

				const error = await rejection(
					auth.api.deleteUser({
						body: { password: "Wrong!Password-2345" },
						headers: user.headers,
					}),
				);

				// 400 (wrong password), not 502: no cancel was attempted.
				expect(error).toMatchObject({
					statusCode: 400,
					body: { code: "INVALID_PASSWORD" },
				});
				await expectIntact(user);
			});

			it("still deletes a user the guards let through", async () => {
				const user = await createUser();

				await expect(
					auth.api.deleteUser({
						body: { password: PASSWORD },
						headers: user.headers,
					}),
				).resolves.toMatchObject({ success: true });

				expect(await db.user.count({ where: { id: user.id } })).toBe(0);
				expect(await db.account.count({ where: { userId: user.id } })).toBe(0);
				expect(await db.session.count({ where: { userId: user.id } })).toBe(0);
			});
		});

		describe("email-confirmed /delete-user/callback", () => {
			async function deletionToken(userId: string) {
				counter += 1;
				const token = `${idPrefix}tok${counter}`;
				const ctx = await auth.$context;
				await ctx.internalAdapter.createVerificationValue({
					value: userId,
					identifier: `delete-account-${token}`,
					expiresAt: new Date(Date.now() + 60_000),
				});
				return token;
			}

			it("refuses a sole owner with 409 and keeps the password and sessions", async () => {
				const user = await createUser();
				await makeSoleOwner(user.id);

				const error = await rejection(
					auth.api.deleteUserCallback({
						query: { token: await deletionToken(user.id) },
						headers: user.headers,
					}),
				);

				expect(error).toMatchObject({
					statusCode: 409,
					body: { code: "SOLE_ORGANIZATION_OWNER" },
				});
				await expectIntact(user);
			});

			it("answers 502 and keeps the user intact when a subscription cannot be cancelled", async () => {
				const user = await createUser();
				await addUncancellableSubscription(user.id);

				const error = await rejection(
					auth.api.deleteUserCallback({
						query: { token: await deletionToken(user.id) },
						headers: user.headers,
					}),
				);

				expect(error).toMatchObject({ statusCode: 502 });
				await expectIntact(user);
			});
		});

		describe("support /admin/remove-user", () => {
			it("refuses a sole owner with 409 and keeps the password and sessions", async () => {
				const admin = await createUser({ role: "admin" });
				const target = await createUser();
				await makeSoleOwner(target.id);

				const error = await rejection(
					auth.api.removeUser({
						body: { userId: target.id },
						headers: admin.headers,
					}),
				);

				expect(error).toMatchObject({
					statusCode: 409,
					body: { code: "SOLE_ORGANIZATION_OWNER" },
				});
				await expectIntact(target);
			});

			it("answers 502 and keeps the user intact when a subscription cannot be cancelled", async () => {
				const admin = await createUser({ role: "admin" });
				const target = await createUser();
				await addUncancellableSubscription(target.id);

				const error = await rejection(
					auth.api.removeUser({
						body: { userId: target.id },
						headers: admin.headers,
					}),
				);

				expect(error).toMatchObject({
					statusCode: 502,
					body: { code: "SUBSCRIPTION_CANCELLATION_FAILED" },
				});
				await expectIntact(target);
			});

			it("refuses a non-admin before any guard touches the target", async () => {
				const caller = await createUser();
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
			});

			it("still removes a user the guards let through", async () => {
				const admin = await createUser({ role: "admin" });
				const target = await createUser();

				await expect(
					auth.api.removeUser({
						body: { userId: target.id },
						headers: admin.headers,
					}),
				).resolves.toMatchObject({ success: true });

				expect(await db.user.count({ where: { id: target.id } })).toBe(0);
			});
		});
	},
);
