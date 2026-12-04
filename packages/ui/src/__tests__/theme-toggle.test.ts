import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
	nextThemeMode,
	ThemeToggle,
	type ThemeToggleProps,
} from "../components/theme-toggle";

const MODES = ["light", "dark"] as const;

function render(props: Partial<ThemeToggleProps> = {}) {
	return renderToStaticMarkup(
		createElement(ThemeToggle, {
			resolvedTheme: "light",
			onThemeChange: () => {},
			modes: MODES,
			label: "Toggle theme",
			...props,
		}),
	);
}

describe("nextThemeMode", () => {
	it("switches light to dark and dark to light", () => {
		expect(nextThemeMode("light", MODES)).toBe("dark");
		expect(nextThemeMode("dark", MODES)).toBe("light");
	});

	it("starts at the first allowed mode while the theme is unknown", () => {
		expect(nextThemeMode(undefined, MODES)).toBe("light");
	});

	it("has nothing to switch to with a single mode", () => {
		expect(nextThemeMode("light", ["light"])).toBeUndefined();
	});
});

describe("ThemeToggle", () => {
	it("renders a ghost icon button named by the passed label", () => {
		const html = render();
		expect(html).toMatch(/^<button[^>]*aria-label="Toggle theme"/);
		expect(html).toContain('type="button"');
		expect(html).toContain('data-variant="ghost"');
	});

	it("renders nothing when config.theme allows only one mode", () => {
		expect(render({ modes: ["dark"] })).toBe("");
	});

	it("shows the moon in light and the sun in dark through the dark class", () => {
		// No mounted check: both icons are in the server HTML and the `dark`
		// class on <html> picks one, so hydration cannot mismatch.
		const html = render({ resolvedTheme: undefined });
		const moon = html.match(/<svg[^>]*lucide-moon[^>]*>/)?.[0] ?? "";
		const sun = html.match(/<svg[^>]*lucide-sun[^>]*>/)?.[0] ?? "";
		expect(moon).toContain("dark:scale-0");
		expect(sun).toMatch(/[" ]scale-0/);
		expect(sun).toContain("dark:scale-100");
	});

	it("turns the icon transition off under prefers-reduced-motion", () => {
		const icons = render().match(/<svg[^>]*>/g) ?? [];
		expect(icons).toHaveLength(2);
		for (const icon of icons) {
			expect(icon).toContain("motion-reduce:transition-none");
		}
	});

	it("calls onThemeChange with the next mode on click", () => {
		const onThemeChange = vi.fn();
		const button = ThemeToggle({
			resolvedTheme: "dark",
			onThemeChange,
			modes: MODES,
			label: "Toggle theme",
		}) as { props: { onClick: () => void } };
		button.props.onClick();
		expect(onThemeChange).toHaveBeenCalledWith("light");
	});
});
