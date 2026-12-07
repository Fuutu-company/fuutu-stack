import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The indicator needs `pl-8` / `pr-8` on its side or it overlaps the label.
// Checked on the source: Radix renders items only while the menu is open.
function itemClasses(file: string, slot: string): string {
	const src = readFileSync(
		new URL(`../components/${file}`, import.meta.url),
		"utf8",
	);
	const at = src.indexOf(`data-slot="${slot}"`);
	expect(at, `${slot} not found in ${file}`).toBeGreaterThan(-1);
	const classes = /"(relative flex[^"]*)"/.exec(src.slice(at))?.[1] ?? "";
	return classes;
}

describe("menu item indicator spacing", () => {
	it.each([
		["dropdown-menu.tsx", "dropdown-menu-radio-item"],
		["dropdown-menu.tsx", "dropdown-menu-checkbox-item"],
	])("%s %s pads the left for its left indicator", (file, slot) => {
		const classes = itemClasses(file, slot).split(" ");
		expect(classes).toContain("pl-8");
		expect(classes).toContain("pr-2");
	});

	it("select item pads the right for its right indicator", () => {
		const classes = itemClasses("select.tsx", "select-item").split(" ");
		expect(classes).toContain("pr-8");
		expect(classes).toContain("pl-2");
	});
});
