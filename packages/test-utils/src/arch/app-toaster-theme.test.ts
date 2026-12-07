import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Toasts follow the app's next-themes `resolvedTheme`, not the OS.

const REPO = join(import.meta.dirname, "../../../..");
const SAAS = join(REPO, "apps/saas");

type Element = { type: unknown; props: Record<string, unknown> };
const h = vi.hoisted(() => {
	const { join } = require("node:path") as typeof import("node:path");
	const dep = (name: string) =>
		join(__dirname, "../../../../apps/saas/node_modules", name);
	return { dep, theme: { resolvedTheme: undefined as string | undefined } };
});

const MockToaster = () => null;
vi.mock(h.dep("next-themes"), () => ({ useTheme: () => h.theme }));
vi.mock(h.dep("@fuutu/ui"), () => ({ Toaster: MockToaster }));

// Non-literal path: the component is `.tsx` this package's tsc must not follow.
const { AppToaster } = (await import(
	/* @vite-ignore */ join(SAAS, "src/modules/shared/components/app-toaster.tsx")
)) as { AppToaster: (props?: Record<string, unknown>) => Element };

describe("AppToaster", () => {
	it.each([
		["dark", "dark"],
		["light", "light"],
		[undefined, "light"],
	])("resolvedTheme %s → Toaster theme %s", (resolved, expected) => {
		h.theme.resolvedTheme = resolved;
		const element = AppToaster();
		expect(element.type).toBe(MockToaster);
		expect(element.props.theme).toBe(expected);
	});

	it("forwards Toaster props, keeping the app's theme", () => {
		h.theme.resolvedTheme = "dark";
		const element = AppToaster({
			position: "top-right",
			offset: { top: 64 },
			theme: "light",
		});
		expect(element.props).toMatchObject({
			position: "top-right",
			offset: { top: 64 },
			theme: "dark",
		});
	});

	// Every corner covers page controls on some page, so toasts let the pointer through.
	it("opens toasts top right below the header, with a close button", () => {
		const element = AppToaster();
		expect(element.props).toMatchObject({
			position: "top-right",
			offset: { top: 64 },
			mobileOffset: { top: 64 },
			closeButton: true,
		});
	});

	it("lets the pointer through a toast but not through its buttons, keeping the app's toast class", () => {
		const element = AppToaster({ toastOptions: { className: "app-toast" } });
		const toastOptions = element.props.toastOptions as { className: string };
		const classes = toastOptions.className.split(" ");
		expect(classes).toContain("pointer-events-none");
		expect(classes).toContain(
			"[&[data-visible=true]:is([data-front=true],[data-expanded=true])_button]:pointer-events-auto",
		);
		expect(classes).toContain("app-toast");
	});
});

function sourceFiles(dir: string, out: string[] = []): string[] {
	for (const entry of readdirSync(dir)) {
		if (entry === "node_modules" || entry.startsWith(".")) continue;
		const path = join(dir, entry);
		if (statSync(path).isDirectory()) sourceFiles(path, out);
		else if (/\.tsx$/.test(entry)) out.push(path);
	}
	return out;
}

describe("Toaster wiring", () => {
	it("the SaaS root layout mounts the themed AppToaster", () => {
		const layout = readFileSync(join(SAAS, "src/app/layout.tsx"), "utf8");
		expect(layout).toMatch(/<AppToaster\b[^>]*\/>/);
		expect(layout).not.toMatch(/<Toaster\b/);
	});

	it("no app renders the bare Toaster outside its themed wrapper", () => {
		const offenders = ["saas", "marketing", "docs"].flatMap((app) =>
			sourceFiles(join(REPO, "apps", app, "src"))
				.filter((file) => !file.endsWith("app-toaster.tsx"))
				.filter((file) => /<Toaster\b/.test(readFileSync(file, "utf8")))
				.map((file) => file.slice(REPO.length + 1)),
		);
		expect(offenders).toEqual([]);
	});
});
