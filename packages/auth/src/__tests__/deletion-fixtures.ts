/**
 * Shared fixtures for the account-deletion integration tests (QA K1):
 * users written straight to the database, so sign-up side effects (welcome
 * mail, payment customer) never reach a provider; every row id starts with
 * `idPrefix` and `cleanup` removes them.
 */
import { db } from "@fuutu/db/internal/client";
import { expect } from "vitest";

type Auth = typeof import("../index")["auth"];

export const FIXTURE_PASSWORD = "Integration!Pass-2345";
/** A provider no kit build resolves: its cancel always fails. */
const UNKNOWN_PROVIDER = "it-unknown-provider";

export type FixtureUser = { id: string; email: string; headers: Headers };

export function createDeletionFixtures(getAuth: () => Auth, idPrefix: string) {
	let counter = 0;
	const next = () => {
		counter += 1;
		return counter;
	};

	async function signIn(email: string): Promise<Headers> {
		const { headers } = await getAuth().api.signInEmail({
			body: { email, password: FIXTURE_PASSWORD },
			returnHeaders: true,
		});
		const cookie = headers
			.getSetCookie()
			.map((c) => c.split(";")[0])
			.join("; ");
		return new Headers({ cookie });
	}

	async function createUser(
		options: { role?: string; id?: string } = {},
	): Promise<FixtureUser> {
		const n = next();
		const id = options.id ?? `${idPrefix}_u${n}`;
		const email = `${id}@example.com`;
		const ctx = await getAuth().$context;
		await db.user.create({
			data: {
				id,
				name: `K1 ${n}`,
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
				password: await ctx.password.hash(FIXTURE_PASSWORD),
			},
		});
		return { id, email, headers: await signIn(email) };
	}

	async function makeSoleOwner(userId: string): Promise<void> {
		const organizationId = `${idPrefix}_o${next()}`;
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

	async function addUncancellableSubscription(userId: string): Promise<void> {
		await db.purchase.create({
			data: {
				type: "SUBSCRIPTION",
				status: "ACTIVE",
				provider: UNKNOWN_PROVIDER,
				priceId: "it-price",
				subscriptionId: `${idPrefix}_sub${next()}`,
				userId,
			},
		});
	}

	/** Sessions and credentials untouched, the password still signs in. */
	async function expectIntact(user: FixtureUser): Promise<void> {
		expect(await db.user.count({ where: { id: user.id } })).toBe(1);
		expect(
			await db.account.count({
				where: { userId: user.id, providerId: "credential" },
			}),
		).toBe(1);
		const session = await getAuth().api.getSession({
			headers: user.headers,
			query: { disableCookieCache: true },
		});
		expect(session?.user.id).toBe(user.id);
		await expect(signIn(user.email)).resolves.toBeInstanceOf(Headers);
	}

	async function deletionToken(userId: string): Promise<string> {
		const token = `${idPrefix}tok${next()}`;
		const ctx = await getAuth().$context;
		await ctx.internalAdapter.createVerificationValue({
			value: userId,
			identifier: `delete-account-${token}`,
			expiresAt: new Date(Date.now() + 60_000),
		});
		return token;
	}

	async function cleanup(): Promise<void> {
		await db.organization.deleteMany({
			where: { id: { startsWith: idPrefix } },
		});
		await db.user.deleteMany({ where: { id: { startsWith: idPrefix } } });
	}

	return {
		addUncancellableSubscription,
		cleanup,
		createUser,
		deletionToken,
		expectIntact,
		makeSoleOwner,
		signIn,
	};
}

/** The error a refused call rejected with; fails when the call succeeded. */
export function rejection(promise: Promise<unknown>): Promise<unknown> {
	return promise.then(
		() => {
			throw new Error("expected the call to be refused");
		},
		(error: unknown) => error,
	);
}
