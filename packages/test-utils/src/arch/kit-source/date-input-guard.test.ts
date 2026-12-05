import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guard test (build-ui skill): date and time fields render through `Input`
 * from `@fuutu/ui`. It stretches the picker indicator, draws the token icon,
 * follows light / dark and opens the picker on a click anywhere in the field
 * (`packages/ui/src/components/input.tsx`). A raw
 * `<input type="date|datetime-local|time|month|week">` skips all of that.
 */

const REPO_ROOT = join(import.meta.dirname, "../../../../../");
const SCAN_ROOTS = ["apps", "packages"];
const SKIP_DIRS = new Set([
	"node_modules",
	".next",
	".turbo",
	".source",
	"dist",
	"coverage",
	"__tests__",
]);
/** The one place that renders the raw element. */
const OWNER = "packages/ui/src/components/input.tsx";

/** `<input` … `type="date"` (or `{"time"}`, `'week'` …) within one tag. */
const RAW_PICKER_INPUT =
	/<input\b[^>]*?\btype=\{?\s*["'`](date|datetime-local|time|month|week)["'`]/g;

function sourceFiles(dir: string): string[] {
	const out: string[] = [];
	for (const name of readdirSync(dir)) {
		if (SKIP_DIRS.has(name)) continue;
		const path = join(dir, name);
		if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
		else if (/\.(tsx|jsx)$/.test(name) && !/\.(test|spec)\./.test(name)) {
			out.push(path);
		}
	}
	return out;
}

function rawPickerInputs(source: string): string[] {
	return [...source.matchAll(RAW_PICKER_INPUT)].map((m) => {
		const line = source.slice(0, m.index).split("\n").length;
		return `${line}: type="${m[1]}"`;
	});
}

describe("date and time fields use Input from @fuutu/ui", () => {
	it("the pattern catches raw date / time inputs and lets Input pass", () => {
		expect(rawPickerInputs('<input type="date" />')).toHaveLength(1);
		expect(
			rawPickerInputs('<input\n\tid="x"\n\ttype={"time"}\n/>'),
		).toHaveLength(1);
		expect(rawPickerInputs("<input type='datetime-local'>")).toHaveLength(1);
		expect(rawPickerInputs('<Input type="date" />')).toEqual([]);
		expect(rawPickerInputs('<input type="file" />')).toEqual([]);
		expect(rawPickerInputs('<input type="text" />')).toEqual([]);
	});

	it("no raw <input type=date|datetime-local|time|month|week> outside packages/ui", () => {
		const offenders: string[] = [];
		for (const root of SCAN_ROOTS) {
			for (const file of sourceFiles(join(REPO_ROOT, root))) {
				const rel = relative(REPO_ROOT, file);
				if (rel === OWNER) continue;
				for (const hit of rawPickerInputs(readFileSync(file, "utf8"))) {
					offenders.push(`${rel}:${hit}`);
				}
			}
		}
		expect(
			offenders,
			'Render date and time fields with <Input type="…"> from @fuutu/ui',
		).toEqual([]);
	});
});
