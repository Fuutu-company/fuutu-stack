import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Button } from "../components/button";
import { countAt, easeOutExpo, parseDurationMs } from "../lib/motion";
import { type PresenceEntry, reconcilePresence } from "../lib/presence";

const MOTION_CSS = readFileSync(
	join(import.meta.dirname, "../styles/motion.css"),
	"utf8",
);

function block(source: string, selector: string): string {
	const start = source.indexOf(selector);
	expect(start, `${selector} block missing`).toBeGreaterThanOrEqual(0);
	const open = source.indexOf("{", start);
	let depth = 0;
	for (let i = open; i < source.length; i++) {
		if (source[i] === "{") depth++;
		if (source[i] === "}") depth--;
		if (depth === 0) return source.slice(open + 1, i);
	}
	throw new Error(`unclosed ${selector}`);
}

const durationNames = (css: string) =>
	[...css.matchAll(/(--duration-[a-z-]+)\s*:/g)].map((m) => m[1]);

describe("motion tokens (motion.css)", () => {
	const root = block(MOTION_CSS, ":root {");
	const tokens = durationNames(root);

	it("defines the duration scale", () => {
		expect(tokens).toEqual(
			expect.arrayContaining([
				"--duration-instant",
				"--duration-fast",
				"--duration-base",
				"--duration-slow",
				"--duration-spring",
			]),
		);
	});

	it("keeps feedback under 100ms and product motion under 500ms", () => {
		for (const name of tokens) {
			const ms = parseDurationMs(
				root.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1] ?? "",
			);
			expect(ms, name).toBeLessThanOrEqual(
				name === "--duration-count" ? 800 : 500,
			);
		}
		expect(
			parseDurationMs(root.match(/--duration-instant:\s*([^;]+);/)?.[1] ?? ""),
		).toBeLessThanOrEqual(100);
	});

	it.each([
		"@media (prefers-reduced-motion: reduce) {\n\t:root {",
		'[data-motion="off"] {',
	])("zeroes every duration under %s", (selector) => {
		const zeroed = block(MOTION_CSS, selector);
		for (const name of tokens) {
			expect(zeroed, name).toMatch(new RegExp(`${name}:\\s*0ms;`));
		}
	});

	it("defines springs as CSS linear() that end at 1", () => {
		for (const name of ["--ease-spring", "--ease-spring-bouncy"]) {
			const value = MOTION_CSS.match(
				new RegExp(`${name}:\\s*linear\\(([^)]*)\\)`),
			)?.[1];
			expect(value, name).toBeTruthy();
			const points = (value ?? "").split(",").map((p) => Number(p.trim()));
			expect(points[0]).toBe(0);
			expect(points.at(-1)).toBe(1);
		}
	});

	it("turns off route transitions for reduced motion", () => {
		expect(MOTION_CSS).toMatch(
			/prefers-reduced-motion: reduce\)\s*\{\s*::view-transition-old\(\*\)/,
		);
	});
});

describe("countAt", () => {
	it("starts at from and ends exactly at to", () => {
		expect(countAt(0, 120, 0)).toBe(0);
		expect(countAt(0, 120, 1)).toBe(120);
		expect(countAt(40, 10, 1)).toBe(10);
	});

	it("rounds to integers when both ends are integers", () => {
		for (const t of [0.1, 0.33, 0.5, 0.77]) {
			expect(Number.isInteger(countAt(0, 987, t))).toBe(true);
		}
	});

	it("clamps progress outside 0..1", () => {
		expect(countAt(0, 50, -1)).toBe(0);
		expect(countAt(0, 50, 2)).toBe(50);
	});

	it("decelerates: most of the distance is covered early", () => {
		expect(easeOutExpo(0.5)).toBeGreaterThan(0.9);
		expect(easeOutExpo(1)).toBe(1);
		expect(easeOutExpo(0)).toBe(0);
	});
});

describe("parseDurationMs", () => {
	it("reads ms and s values", () => {
		expect(parseDurationMs("220ms")).toBe(220);
		expect(parseDurationMs(" 0.3s")).toBe(300);
		expect(parseDurationMs("0ms")).toBe(0);
	});
	it("falls back for empty or invalid values", () => {
		expect(parseDurationMs("", 150)).toBe(150);
		expect(parseDurationMs("fast", 150)).toBe(150);
	});
});

describe("reconcilePresence", () => {
	const key = (item: { id: string }) => item.id;
	const present = (ids: string[]): PresenceEntry<{ id: string }>[] =>
		ids.map((id) => ({ key: id, item: { id }, state: "present" }));

	it("marks new items as entering and keeps the rest present", () => {
		const next = reconcilePresence(
			present(["a", "b"]),
			[{ id: "a" }, { id: "x" }, { id: "b" }],
			key,
		);
		expect(next.map((e) => [e.key, e.state])).toEqual([
			["a", "present"],
			["x", "entering"],
			["b", "present"],
		]);
	});

	it("keeps removed items in place as exiting", () => {
		const next = reconcilePresence(
			present(["a", "b", "c"]),
			[{ id: "a" }, { id: "c" }],
			key,
		);
		expect(next.map((e) => [e.key, e.state])).toEqual([
			["a", "present"],
			["b", "exiting"],
			["c", "present"],
		]);
	});

	it("brings an exiting item back when it reappears (rollback)", () => {
		const exiting = reconcilePresence(present(["a", "b"]), [{ id: "a" }], key);
		const back = reconcilePresence(exiting, [{ id: "a" }, { id: "b" }], key);
		expect(back.map((e) => [e.key, e.state])).toEqual([
			["a", "present"],
			["b", "present"],
		]);
	});

	it("uses the latest item data for present rows", () => {
		const next = reconcilePresence(
			[{ key: "a", item: { id: "a", v: 1 }, state: "present" }],
			[{ id: "a", v: 2 }],
			key,
		);
		expect(next[0]?.item).toEqual({ id: "a", v: 2 });
	});

	// Regression: an optimistic row for an item that is already listed (re-
	// inviting a pending email) produced two rows with one React key.
	it("keeps only the first item when two share a key", () => {
		const next = reconcilePresence(
			present(["a"]),
			[{ id: "a" }, { id: "b" }, { id: "a" }],
			key,
		);
		expect(next.map((e) => [e.key, e.state])).toEqual([
			["a", "present"],
			["b", "entering"],
		]);
		const first = reconcilePresence(null, [{ id: "a" }, { id: "a" }], key);
		expect(first).toHaveLength(1);
	});

	it("does not animate the first render", () => {
		const first = reconcilePresence(null, [{ id: "a" }, { id: "b" }], key);
		expect(first.every((e) => e.state === "present")).toBe(true);
	});
});

describe("Button status", () => {
	it("renders unchanged markup without a status", () => {
		const html = renderToString(createElement(Button, null, "Save"));
		expect(html).not.toContain("data-status");
		expect(html).not.toContain("aria-busy");
		expect(html).toMatch(/>Save<\/button>$/);
	});

	it("keeps the label in layout and marks a pending button busy", () => {
		const html = renderToString(
			createElement(Button, { status: "pending" }, "Save"),
		);
		expect(html).toContain('data-status="pending"');
		expect(html).toContain('aria-busy="true"');
		expect(html).toContain('aria-disabled="true"');
		expect(html).not.toMatch(/\sdisabled=""/);
		expect(html).toContain("Save");
	});

	it("shows the success check without staying busy", () => {
		const html = renderToString(
			createElement(Button, { status: "success" }, "Save"),
		);
		expect(html).toContain('data-slot="success-check"');
		expect(html).not.toContain("aria-busy");
	});
});
