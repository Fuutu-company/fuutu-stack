import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

/**
 * `optimisticUpdate` (apps/saas/src/lib/optimistic.ts) is the one pattern for
 * optimistic UI with TanStack Query: cancel in-flight reads, snapshot,
 * apply the change at once, roll back to the snapshot on error, then
 * refetch either way. The rollback must restore the exact snapshot even when
 * the cache changed meanwhile, and must not touch other keys.
 */

const ROOT = join(import.meta.dirname, "../../../..");
// Non-literal path: an app module outside this package's tsc project.
const MODULE = join(ROOT, "apps/saas/src/lib/optimistic.ts");

type Key = readonly unknown[];
interface Cache {
	cancelQueries(filters: { queryKey: Key }): Promise<void>;
	invalidateQueries(filters: { queryKey: Key }): Promise<void>;
	getQueryData(key: Key): unknown;
	setQueryData(key: Key, value: unknown): unknown;
}
const { optimisticUpdate } = (await import(/* @vite-ignore */ MODULE)) as {
	optimisticUpdate: <TData, TVars>(
		cache: Cache,
		options: {
			queryKey: Key;
			update: (data: TData, variables: TVars) => TData;
			onRollback?: (error: unknown, variables: TVars) => void;
		},
	) => {
		onMutate: (variables: TVars) => Promise<{ rollback: () => void }>;
		onError: (
			error: unknown,
			variables: TVars,
			context: { rollback: () => void } | undefined,
		) => void;
		onSettled: () => Promise<void>;
	};
};

function fakeCache(initial: Record<string, unknown>) {
	const store = new Map(Object.entries(initial));
	const k = (key: Key) => JSON.stringify(key);
	const cache: Cache = {
		cancelQueries: vi.fn(async () => {}),
		invalidateQueries: vi.fn(async () => {}),
		getQueryData: (key) => store.get(k(key)),
		setQueryData: (key, value) => {
			store.set(k(key), value);
			return value;
		},
	};
	return { cache, read: (key: Key) => store.get(k(key)) };
}

const KEY = ["org", "acme"] as const;
const OTHER = ["org", "other"] as const;
type Org = { invites: string[] };
const addInvite = (org: Org, email: string): Org => ({
	invites: [...org.invites, email],
});

describe("optimisticUpdate", () => {
	it("applies the change at once and cancels in-flight reads first", async () => {
		const { cache, read } = fakeCache({
			[JSON.stringify(KEY)]: { invites: ["a@x.io"] },
		});
		const handlers = optimisticUpdate<Org, string>(cache, {
			queryKey: KEY,
			update: addInvite,
		});
		await handlers.onMutate("b@x.io");
		expect(cache.cancelQueries).toHaveBeenCalledWith({ queryKey: KEY });
		expect(read(KEY)).toEqual({ invites: ["a@x.io", "b@x.io"] });
	});

	it("rolls back to the snapshot on error and reports the rollback", async () => {
		const { cache, read } = fakeCache({
			[JSON.stringify(KEY)]: { invites: ["a@x.io"] },
			[JSON.stringify(OTHER)]: { invites: ["z@x.io"] },
		});
		const onRollback = vi.fn();
		const handlers = optimisticUpdate<Org, string>(cache, {
			queryKey: KEY,
			update: addInvite,
			onRollback,
		});
		const context = await handlers.onMutate("b@x.io");
		// Something else wrote meanwhile — the rollback still wins.
		cache.setQueryData(KEY, { invites: ["a@x.io", "b@x.io", "c@x.io"] });
		const error = new Error("seat limit");
		handlers.onError(error, "b@x.io", context);
		expect(read(KEY)).toEqual({ invites: ["a@x.io"] });
		expect(read(OTHER)).toEqual({ invites: ["z@x.io"] });
		expect(onRollback).toHaveBeenCalledWith(error, "b@x.io");
	});

	it("does nothing to the cache when there is no data yet", async () => {
		const { cache, read } = fakeCache({});
		const update = vi.fn(addInvite);
		const handlers = optimisticUpdate<Org, string>(cache, {
			queryKey: KEY,
			update,
		});
		const context = await handlers.onMutate("b@x.io");
		expect(update).not.toHaveBeenCalled();
		expect(read(KEY)).toBeUndefined();
		handlers.onError(new Error("x"), "b@x.io", context);
		expect(read(KEY)).toBeUndefined();
	});

	it("refetches the key when the mutation settles", async () => {
		const { cache } = fakeCache({ [JSON.stringify(KEY)]: { invites: [] } });
		const handlers = optimisticUpdate<Org, string>(cache, {
			queryKey: KEY,
			update: addInvite,
		});
		await handlers.onSettled();
		expect(cache.invalidateQueries).toHaveBeenCalledWith({ queryKey: KEY });
	});
});
