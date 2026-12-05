import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Button } from "../components/button";
import { SuccessCheck } from "../components/success-check";
import { Switch } from "../components/switch";
import { Tabs, TabsList, TabsTrigger } from "../components/tabs";
import {
	BUTTON_SUCCESS_MS,
	MOTION_DURATION_TOKENS,
	parseDurationMs,
	shouldFlashSuccess,
} from "../lib/motion";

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

const declared = (css: string) =>
	Object.fromEntries(
		[...css.matchAll(/(--duration-[a-z-]+)\s*:\s*([^;]+);/g)].map((m) => [
			m[1],
			m[2],
		]),
	) as Record<string, string>;

describe("motion tokens (motion.css)", () => {
	const root = declared(block(MOTION_CSS, ":root {"));

	it("defines exactly the documented duration tokens", () => {
		expect(Object.keys(root).sort()).toEqual(
			[...MOTION_DURATION_TOKENS].sort(),
		);
	});

	it("keeps every token at or under 500ms and feedback under 100ms", () => {
		for (const [name, value] of Object.entries(root)) {
			const ms = parseDurationMs(value, Number.NaN);
			expect(ms, name).not.toBeNaN();
			expect(ms, name).toBeLessThanOrEqual(500);
		}
		expect(
			parseDurationMs(root["--duration-instant"] ?? ""),
		).toBeLessThanOrEqual(100);
	});

	it.each([
		"@media (prefers-reduced-motion: reduce) {\n\t:root {",
		'[data-motion="off"] {',
	])("zeroes every duration under %s", (selector) => {
		const zeroed = declared(block(MOTION_CSS, selector));
		for (const name of MOTION_DURATION_TOKENS) {
			expect(zeroed[name], name).toBe("0ms");
		}
	});

	it("defines springs as CSS linear() from 0 to 1", () => {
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

	it("has no route transitions to turn off: navigations swap, the shell stays put", () => {
		// Route View Transitions were removed (owner feedback: transition +
		// skeleton + reveal stacked up). skeleton-presence.test.ts covers the
		// delayed skeleton and the conditional reveal.
		expect(MOTION_CSS).not.toMatch(/::view-transition/);
	});

	it("never animates with a raw duration", () => {
		const animations = [...MOTION_CSS.matchAll(/animation:\s*([^;]+);/g)].map(
			(m) => m[1] ?? "",
		);
		for (const value of animations) {
			expect(value, value).not.toMatch(/\d+m?s\b/);
		}
	});
});

describe("parseDurationMs", () => {
	it("reads ms and s values, as browsers normalize them", () => {
		expect(parseDurationMs("220ms")).toBe(220);
		expect(parseDurationMs(" .22s")).toBe(220);
		expect(parseDurationMs("0ms")).toBe(0);
	});
	it("falls back for empty or invalid values", () => {
		expect(parseDurationMs("", 150)).toBe(150);
		expect(parseDurationMs("fast", 150)).toBe(150);
	});
});

describe("Button status", () => {
	it("renders unchanged markup without a status", () => {
		const html = renderToString(createElement(Button, null, "Save"));
		expect(html).not.toContain("data-status");
		expect(html).not.toContain("aria-busy");
		expect(html).toMatch(/>Save<\/button>$/);
	});

	it("keeps the label in layout and stays focusable while pending", () => {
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

	it("idle with a status renders the label and no overlay icon", () => {
		const html = renderToString(
			createElement(Button, { status: "idle" }, "Save"),
		);
		expect(html).toContain('data-status="idle"');
		expect(html).not.toContain("<svg");
		expect(html).not.toContain("aria-disabled");
	});

	// Regression: Button passed `onClick={undefined}` (and `aria-disabled`)
	// to its asChild child, which overwrote the child's own handler — the
	// docs sidebar trigger (`<Button asChild><SidebarCollapseTrigger>`)
	// stopped toggling.
	it("passes no undefined handler or status props to an asChild child", () => {
		let received: Record<string, unknown> = {};
		const Trigger = (props: Record<string, unknown>) => {
			received = props;
			return createElement("button", { type: "button" }, "Toggle");
		};
		renderToString(
			createElement(Button, { asChild: true }, createElement(Trigger)),
		);
		expect("onClick" in received).toBe(false);
		expect("aria-disabled" in received).toBe(false);
		expect("aria-busy" in received).toBe(false);
		expect("data-status" in received).toBe(false);
	});

	it("still hands a given onClick to an asChild child", () => {
		let received: Record<string, unknown> = {};
		const Trigger = (props: Record<string, unknown>) => {
			received = props;
			return createElement("button", { type: "button" }, "Toggle");
		};
		const onClick = () => {};
		renderToString(
			createElement(Button, { asChild: true, onClick }, createElement(Trigger)),
		);
		expect(received.onClick).toBe(onClick);
	});

	it("keeps an explicit disabled", () => {
		const html = renderToString(
			createElement(Button, { status: "idle", disabled: true }, "Save"),
		);
		expect(html).toMatch(/\sdisabled=""/);
	});
});

describe("useButtonStatus success flash", () => {
	it("flashes only on pending → done with success", () => {
		expect(shouldFlashSuccess(true, false, true)).toBe(true);
		expect(shouldFlashSuccess(true, false, false)).toBe(false);
		expect(shouldFlashSuccess(false, false, true)).toBe(false);
		expect(shouldFlashSuccess(true, true, true)).toBe(false);
	});
	it("shows the check briefly — long enough to see, short enough to retry", () => {
		expect(BUTTON_SUCCESS_MS).toBeGreaterThanOrEqual(800);
		expect(BUTTON_SUCCESS_MS).toBeLessThanOrEqual(1500);
	});
});

describe("Button pendingLabel", () => {
	it("is read to screen readers only while pending", () => {
		const pending = renderToString(
			createElement(
				Button,
				{ status: "pending", pendingLabel: "Saving…" },
				"Save",
			),
		);
		expect(pending).toContain('<span class="sr-only">Saving…</span>');
		const idle = renderToString(
			createElement(
				Button,
				{ status: "idle", pendingLabel: "Saving…" },
				"Save",
			),
		);
		expect(idle).not.toContain("Saving…");
	});
});

describe("animated primitives use the tokens", () => {
	it("success check is decorative and animated by utilities", () => {
		const html = renderToString(createElement(SuccessCheck));
		expect(html).toContain('aria-hidden="true"');
		expect(html).toContain("motion-pop");
		expect(html).toContain("motion-check-draw");
	});

	it("switch thumb moves on the bouncy spring", () => {
		const html = renderToString(createElement(Switch));
		expect(html).toContain("ease-spring-bouncy");
		expect(html).toContain("duration-(--duration-spring-bouncy)");
	});

	it("tabs render the active pill on the trigger until the list has measured", () => {
		const html = renderToString(
			createElement(
				Tabs,
				{ defaultValue: "a" },
				createElement(
					TabsList,
					null,
					createElement(TabsTrigger, { value: "a" }, "A"),
					createElement(TabsTrigger, { value: "b" }, "B"),
				),
			),
		);
		expect(html).toContain('data-indicator="off"');
		expect(html).not.toContain('data-slot="tabs-indicator"');
		expect(html).toContain("data-[state=active]:bg-background");
	});
});
