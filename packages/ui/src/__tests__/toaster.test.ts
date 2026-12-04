import { isValidElement, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ Toaster: () => null }));

const { Toaster } = await import("../components/sonner");

type SonnerProps = {
	theme?: string;
	richColors?: boolean;
	style?: Record<string, string>;
	toastOptions?: { classNames?: Record<string, string> };
};

/** The element our Toaster hands to Sonner (one level, no DOM needed). */
function sonnerProps(theme: "light" | "dark"): SonnerProps {
	const element = Toaster({ theme }) as ReactElement<SonnerProps>;
	expect(isValidElement(element)).toBe(true);
	return element.props;
}

describe("Toaster", () => {
	// Regression: the wrapper defaulted to theme="system", so toasts followed
	// the OS (black in a light app on a dark-mode Mac) instead of the app.
	it.each(["light", "dark"] as const)(
		"passes the app theme %s to Sonner",
		(theme) => {
			expect(sonnerProps(theme).theme).toBe(theme);
		},
	);

	it("colors toasts through Sonner's variables, from the kit tokens", () => {
		// Sonner's CSS is unlayered and beats Tailwind utilities, so the
		// surface must be set through its variables, not utility classes.
		const { style, richColors } = sonnerProps("light");
		expect(richColors).toBe(true);
		expect(style?.["--normal-bg"]).toBe("var(--popover)");
		expect(style?.["--normal-text"]).toBe("var(--popover-foreground)");
		for (const [type, token] of [
			["success", "success"],
			["error", "destructive"],
			["warning", "warning"],
			["info", "info"],
		]) {
			expect(style?.[`--${type}-bg`]).toContain(`var(--${token})`);
			expect(style?.[`--${type}-bg`]).toContain("var(--popover)");
			expect(style?.[`--${type}-text`]).toBe("var(--popover-foreground)");
		}
	});

	it("marks each status toast with an accent in its status color", () => {
		const toast = sonnerProps("dark").toastOptions?.classNames?.toast ?? "";
		expect(toast).toContain("data-[type=success]:border-s-success!");
		expect(toast).toContain("data-[type=error]:border-s-destructive!");
		expect(toast).toContain("data-[type=warning]:border-s-warning!");
		expect(toast).toContain("data-[type=info]:border-s-info!");
	});
});
