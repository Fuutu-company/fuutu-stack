import {
	Children,
	createElement,
	isValidElement,
	type ReactElement,
	type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
	LocaleSwitcher,
	type LocaleSwitcherProps,
} from "../components/locale-switcher";

const LOCALES = [
	{ value: "en", label: "English", icon: createElement("i", { id: "gb" }) },
	{ value: "de", label: "Deutsch", icon: createElement("i", { id: "de" }) },
];

function props(overrides: Partial<LocaleSwitcherProps> = {}) {
	return {
		locales: LOCALES,
		current: "de",
		onSelect: () => {},
		labels: { trigger: "Switch language" },
		...overrides,
	};
}

const render = (overrides: Partial<LocaleSwitcherProps> = {}) =>
	renderToStaticMarkup(createElement(LocaleSwitcher, props(overrides)));

type AnyElement = ReactElement<
	{ children?: ReactNode } & Record<string, unknown>
>;

/** Depth-first search through the element tree LocaleSwitcher returns. */
function find(
	node: ReactNode,
	match: (el: AnyElement) => boolean,
): AnyElement | undefined {
	if (!isValidElement(node)) return undefined;
	const el = node as AnyElement;
	if (match(el)) return el;
	for (const child of Children.toArray(el.props.children)) {
		const hit = find(child, match);
		if (hit) return hit;
	}
	return undefined;
}

describe("LocaleSwitcher", () => {
	it("renders a ghost trigger named by the label, with the active flag and code", () => {
		const html = render();
		expect(html).toMatch(/^<button[^>]*aria-label="Switch language"/);
		expect(html).toContain('data-variant="ghost"');
		expect(html).toContain('<i id="de"></i>');
		expect(html).not.toContain('<i id="gb"></i>');
		expect(html).toMatch(/uppercase">de<\/span>/);
	});

	it("renders nothing with a single locale", () => {
		expect(render({ locales: LOCALES.slice(0, 1) })).toBe("");
	});

	it("disables the trigger while the app switches", () => {
		expect(render({ pending: true })).toMatch(/<button[^>]*disabled=""/);
	});

	it("lists every locale as a radio item with the active one as value", () => {
		const tree = LocaleSwitcher(props()) as AnyElement;
		const group = find(tree, (el) => "onValueChange" in el.props);
		expect(group?.props.value).toBe("de");
		const items = Children.toArray(group?.props.children) as AnyElement[];
		expect(items.map((item) => item.props.value)).toEqual(["en", "de"]);
		expect(items.map((item) => item.props.lang)).toEqual(["en", "de"]);
	});

	it("calls onSelect only for a different locale", () => {
		const onSelect = vi.fn();
		const tree = LocaleSwitcher(props({ onSelect })) as AnyElement;
		const group = find(tree, (el) => "onValueChange" in el.props);
		const change = group?.props.onValueChange as (value: string) => void;
		change("de");
		expect(onSelect).not.toHaveBeenCalled();
		change("en");
		expect(onSelect).toHaveBeenCalledWith("en");
	});
});
