/**
 * Property tests for the entitlement merge (`../merge`): random plan
 * catalogs and random sets of held plans, checked against the rules —
 * most generous per key, union of features, credits = max per meter
 * (never a sum), order-independent. Seeded PRNG: failures reproduce.
 */
import { planCatalogFixture } from "@fuutu/test-utils";
import { describe, expect, it, vi } from "vitest";

// Mutable catalog the merge reads — refilled with random values per run.
const catalog = vi.hoisted(() => ({
	LIMITS: {} as Record<string, Record<string, unknown>>,
	CREDITS: {} as Record<string, Record<string, unknown>>,
}));

vi.mock("../config", async (importOriginal) => ({
	...(await importOriginal<typeof import("../config")>()),
	...(await import("@fuutu/test-utils")).planCatalogFixture,
	LIMITS: catalog.LIMITS,
	CREDITS: catalog.CREDITS,
}));

import type { LimitValue, PlanId } from "../config";
import { getFeaturesForTier, planIdToTier } from "../features";
import {
	type CreditSourceInput,
	creditGrantValue,
	highestTier,
	mergeCredits,
	mergeFeatureIds,
	mergeLimits,
	mostGenerous,
	pickDisplaySource,
	SOURCE_KIND_ORDER,
} from "../merge";

const PLAN_IDS = Object.keys(planCatalogFixture.PLANS) as PlanId[];
const LIMIT_KEYS = ["organizations", "membersPerOrg", "apiKeys", "x_custom"];
const METERS = ["ai_tokens", "api_calls", "documents", "images"];
const RUNS = 400;

function prng(seed: number) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

type Rand = ReturnType<typeof prng>;
const int = (r: Rand, max: number) => Math.floor(r() * max);
const pick = <T>(r: Rand, xs: readonly T[]): T => xs[int(r, xs.length)] as T;

function limitValue(r: Rand): LimitValue {
	const roll = r();
	if (roll < 0.15) return false;
	if (roll < 0.3) return "unlimited";
	return int(r, 6) * 10;
}

function shuffle<T>(r: Rand, xs: readonly T[]): T[] {
	const out = [...xs];
	for (let i = out.length - 1; i > 0; i--) {
		const j = int(r, i + 1);
		[out[i], out[j]] = [out[j] as T, out[i] as T];
	}
	return out;
}

function randomCatalog(r: Rand) {
	for (const planId of PLAN_IDS) {
		catalog.LIMITS[planId] = Object.fromEntries(
			LIMIT_KEYS.filter(() => r() > 0.1).map((k) => [k, limitValue(r)]),
		);
		catalog.CREDITS[planId] = Object.fromEntries(
			METERS.filter(() => r() > 0.2).map((m) => [
				m,
				r() < 0.15 ? { perSeat: int(r, 5) * 100 } : limitValue(r),
			]),
		);
	}
}

function randomHeld(r: Rand): PlanId[] {
	return Array.from({ length: 1 + int(r, 4) }, () => pick(r, PLAN_IDS));
}

const rank = (v: LimitValue) =>
	v === "unlimited"
		? Number.POSITIVE_INFINITY
		: v === false
			? Number.NEGATIVE_INFINITY
			: v;

describe("mostGenerous", () => {
	it("is an upper bound taken from the inputs, order-independent and idempotent", () => {
		const r = prng(1);
		for (let i = 0; i < RUNS; i++) {
			const values = Array.from({ length: 1 + int(r, 5) }, () => limitValue(r));
			const best = mostGenerous(values);
			expect(values).toContain(best);
			for (const v of values)
				expect(rank(best)).toBeGreaterThanOrEqual(rank(v));
			expect(mostGenerous(shuffle(r, values))).toEqual(best);
			expect(mostGenerous([...values, best])).toEqual(best);
		}
	});

	it("never decreases when a value is added", () => {
		const r = prng(2);
		for (let i = 0; i < RUNS; i++) {
			const values = Array.from({ length: int(r, 5) }, () => limitValue(r));
			const before = mostGenerous(values);
			const after = mostGenerous([...values, limitValue(r)]);
			expect(rank(after)).toBeGreaterThanOrEqual(rank(before));
		}
	});

	it("orders false < numbers < unlimited and is false for no values", () => {
		expect(mostGenerous([])).toBe(false);
		expect(mostGenerous([2, 5])).toBe(5);
		expect(mostGenerous([false, 10])).toBe(10);
		expect(mostGenerous([10, "unlimited"])).toBe("unlimited");
		expect(mostGenerous([0, false])).toBe(0);
	});
});

describe("mergeLimits", () => {
	it("each key is the most generous value of the held plans", () => {
		const r = prng(3);
		for (let i = 0; i < RUNS; i++) {
			randomCatalog(r);
			const held = randomHeld(r);
			const merged = mergeLimits(held) as unknown as Record<string, LimitValue>;
			for (const key of LIMIT_KEYS) {
				const values = held.map(
					(p) => (catalog.LIMITS[p]?.[key] as LimitValue | undefined) ?? false,
				);
				const present = held.some((p) => key in (catalog.LIMITS[p] ?? {}));
				if (!present) {
					expect(merged).not.toHaveProperty(key);
					continue;
				}
				expect(merged[key]).toEqual(mostGenerous(values));
			}
			expect(mergeLimits(shuffle(r, held))).toEqual(merged);
		}
	});

	it("holding one plan yields exactly that plan's limits", () => {
		const r = prng(4);
		for (let i = 0; i < RUNS; i++) {
			randomCatalog(r);
			const planId = pick(r, PLAN_IDS);
			expect(mergeLimits([planId])).toEqual(catalog.LIMITS[planId]);
		}
	});

	it("adding a plan never lowers a limit", () => {
		const r = prng(5);
		for (let i = 0; i < RUNS; i++) {
			randomCatalog(r);
			const held = randomHeld(r);
			const before = mergeLimits(held) as unknown as Record<string, LimitValue>;
			const after = mergeLimits([
				...held,
				pick(r, PLAN_IDS),
			]) as unknown as Record<string, LimitValue>;
			for (const [key, value] of Object.entries(before)) {
				expect(rank(after[key] as LimitValue)).toBeGreaterThanOrEqual(
					rank(value),
				);
			}
		}
	});
});

describe("mergeFeatureIds", () => {
	it("is the union of every held plan's features (= the highest tier's)", () => {
		const r = prng(6);
		for (let i = 0; i < RUNS; i++) {
			const held = randomHeld(r);
			const merged = new Set(mergeFeatureIds(held));
			for (const planId of held) {
				for (const f of getFeaturesForTier(planIdToTier(planId))) {
					expect(merged.has(f.id)).toBe(true);
				}
			}
			const top = getFeaturesForTier(highestTier(held)).map((f) => f.id);
			expect([...merged].sort()).toEqual([...top].sort());
		}
	});
});

describe("mergeCredits", () => {
	function randomSources(r: Rand): CreditSourceInput[] {
		return randomHeld(r).map((planId) => ({
			planId,
			managed: r() < 0.5,
			seats: 1 + int(r, 10),
		}));
	}

	it("per meter: the max of the sources' grants, supplied by the leader — never a sum", () => {
		const r = prng(7);
		for (let i = 0; i < RUNS; i++) {
			randomCatalog(r);
			const sources = randomSources(r);
			const merged = mergeCredits(sources);
			for (const meter of METERS) {
				const values = sources.map((s) =>
					creditGrantValue(
						catalog.CREDITS[s.planId]?.[meter] as never,
						s.seats,
					),
				);
				const granting = values.filter((v) => v !== false && v !== 0);
				if (granting.length === 0) {
					expect(merged).not.toHaveProperty(meter);
					continue;
				}
				const entry = merged[meter];
				expect(entry).toBeDefined();
				if (!entry) continue;
				expect(entry.amount).toEqual(mostGenerous(granting));
				// The amount is one source's grant, not a total.
				expect(values[entry.leader]).toEqual(entry.amount);
			}
		}
	});

	it("holding the same plan twice grants it once (no double allowance)", () => {
		const r = prng(8);
		for (let i = 0; i < RUNS; i++) {
			randomCatalog(r);
			const planId = pick(r, PLAN_IDS);
			const once = mergeCredits([{ planId, managed: true }]);
			const twice = mergeCredits([
				{ planId, managed: true },
				{ planId, managed: false },
			]);
			for (const [meter, entry] of Object.entries(once)) {
				expect(twice[meter]?.amount).toEqual(entry.amount);
			}
		}
	});

	it("the amount does not depend on source order; ties prefer a managed source", () => {
		const r = prng(9);
		for (let i = 0; i < RUNS; i++) {
			randomCatalog(r);
			const sources = randomSources(r);
			const a = mergeCredits(sources);
			const b = mergeCredits(shuffle(r, sources));
			for (const meter of Object.keys(a)) {
				expect(b[meter]?.amount).toEqual(a[meter]?.amount);
			}
			for (const [meter, entry] of Object.entries(a)) {
				const tiedManaged = sources.some(
					(s) =>
						s.managed &&
						creditGrantValue(
							catalog.CREDITS[s.planId]?.[meter] as never,
							s.seats,
						) === entry.amount,
				);
				if (tiedManaged) expect(sources[entry.leader]?.managed).toBe(true);
			}
		}
	});

	it("unlimited beats every amount; perSeat scales with seats", () => {
		catalog.CREDITS.free = { ai_tokens: 1000 };
		catalog.CREDITS.pro = { ai_tokens: { perSeat: 300 } };
		catalog.CREDITS.enterprise = { ai_tokens: "unlimited" };
		expect(
			mergeCredits([
				{ planId: "free" as PlanId, managed: false },
				{ planId: "pro" as PlanId, managed: true, seats: 5 },
			]).ai_tokens,
		).toEqual({ amount: 1500, leader: 1 });
		expect(
			mergeCredits([
				{ planId: "pro" as PlanId, managed: true, seats: 2 },
				{ planId: "free" as PlanId, managed: false },
			]).ai_tokens,
		).toEqual({ amount: 1000, leader: 1 });
		expect(
			mergeCredits([
				{ planId: "pro" as PlanId, managed: true, seats: 50 },
				{ planId: "enterprise" as PlanId, managed: false },
			]).ai_tokens,
		).toEqual({ amount: "unlimited", leader: 1 });
	});
});

describe("pickDisplaySource", () => {
	it("shows a highest-tier plan, preferring billing truth on a tie", () => {
		const r = prng(10);
		for (let i = 0; i < RUNS; i++) {
			const sources = randomHeld(r).map((planId) => ({
				planId,
				kind: pick(r, SOURCE_KIND_ORDER),
			}));
			const shown = sources[pickDisplaySource(sources)];
			expect(shown).toBeDefined();
			if (!shown) continue;
			expect(planIdToTier(shown.planId)).toBe(
				highestTier(sources.map((s) => s.planId)),
			);
			for (const s of sources) {
				if (planIdToTier(s.planId) === planIdToTier(shown.planId)) {
					expect(SOURCE_KIND_ORDER.indexOf(shown.kind)).toBeLessThanOrEqual(
						SOURCE_KIND_ORDER.indexOf(s.kind),
					);
				}
			}
		}
		expect(pickDisplaySource([])).toBe(-1);
	});
});
