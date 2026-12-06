import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Input, openPickerFromPadding } from "../components/input";

function classesOf(type: string): string[] {
	const html = renderToString(createElement(Input, { type }));
	return (/class="([^"]*)"/.exec(html)?.[1] ?? "")
		.replaceAll("&amp;", "&")
		.split(" ");
}

const INDICATOR = "[&::-webkit-calendar-picker-indicator]";

describe("Input date variant", () => {
	it.each(["date", "datetime-local", "month", "week", "time"])(
		"%s stretches the picker indicator over the empty field area",
		(type) => {
			const classes = classesOf(type);
			// block (not flex) lets the inner edit container fill the field
			expect(classes).toContain("block");
			expect(classes).not.toContain("flex");
			expect(classes).toContain(`${INDICATOR}:flex-1`);
			expect(classes).toContain(`${INDICATOR}:cursor-pointer`);
			// icon drawn with a token color, right-aligned
			expect(classes).toContain(`${INDICATOR}:bg-muted-foreground`);
			expect(classes.join(" ")).toMatch(/_right_center/);
			// native picker follows light / dark
			expect(classes).toContain("scheme-light");
			expect(classes).toContain("dark:scheme-dark");
		},
	);

	it("draws a calendar on date types and a clock on time", () => {
		// lucide calendar: the `M8 2v4` tick; lucide clock: the circle
		for (const type of ["date", "datetime-local", "month", "week"]) {
			const icon = classesOf(type).join(" ");
			expect(icon).toContain("M8%202v4");
			expect(icon).not.toContain("circle");
		}
		const clock = classesOf("time").join(" ");
		expect(clock).toContain("circle");
		expect(clock).not.toContain("M8%202v4");
	});

	it("leaves other input types alone", () => {
		const classes = classesOf("text");
		expect(classes).toContain("flex");
		expect(classes.join(" ")).not.toContain("calendar-picker-indicator");
	});
});

describe("openPickerFromPadding", () => {
	afterEach(() => vi.unstubAllGlobals());

	// 200×40 field at (0,0) with 1px border, 14px / 4px padding
	function setup(over: Partial<HTMLInputElement> = {}) {
		vi.stubGlobal("window", {
			getComputedStyle: () => ({
				paddingLeft: "14px",
				paddingRight: "14px",
				paddingTop: "4px",
				paddingBottom: "4px",
				borderLeftWidth: "1px",
				borderRightWidth: "1px",
				borderTopWidth: "1px",
				borderBottomWidth: "1px",
			}),
		});
		const showPicker = vi.fn();
		const input = {
			type: "date",
			disabled: false,
			readOnly: false,
			showPicker,
			getBoundingClientRect: () => ({
				left: 0,
				top: 0,
				right: 200,
				bottom: 40,
			}),
			...over,
		} as unknown as HTMLInputElement;
		const click = (clientX: number, clientY: number) =>
			openPickerFromPadding({ currentTarget: input, clientX, clientY });
		return { showPicker, click };
	}

	it("opens the picker from the padding around the fields", () => {
		const { showPicker, click } = setup();
		click(5, 20); // left padding
		click(195, 20); // right padding
		click(100, 2); // top padding
		expect(showPicker).toHaveBeenCalledTimes(3);
	});

	it("leaves clicks inside the content box to the browser (segments stay editable)", () => {
		const { showPicker, click } = setup();
		click(30, 20);
		click(150, 20);
		expect(showPicker).not.toHaveBeenCalled();
	});

	it("does nothing on a disabled or read-only field", () => {
		for (const over of [{ disabled: true }, { readOnly: true }]) {
			const { showPicker, click } = setup(over);
			click(5, 20);
			expect(showPicker).not.toHaveBeenCalled();
		}
	});

	it("swallows browsers that refuse showPicker", () => {
		const { click } = setup({
			showPicker: () => {
				throw new DOMException("not allowed", "NotAllowedError");
			},
		});
		expect(() => click(5, 20)).not.toThrow();
	});
});
