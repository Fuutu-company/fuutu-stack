import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The `/design` page shows the real app shell and auth forms, fed with demo
 * data inside an inert frame — never hand-made copies of them. Copies drift:
 * the old sidebar demo no longer looked like the app sidebar. This guard
 * fails when the page stops rendering a real component, when a copy comes
 * back, or when a real component reads the live route instead of the
 * preview's.
 */

const SAAS_SRC = join(import.meta.dirname, "../../../../../apps/saas/src");
const DESIGN_DIR = join(SAAS_SRC, "modules/app/design-system");
const COMPONENTS = join(SAAS_SRC, "modules/app/components");
const LAYOUT = join(SAAS_SRC, "modules/app/layouts/dashboard-layout.tsx");

/** The hand-made copies this page used to show. */
const REMOVED_COPIES = [
	"components/components/sidebar-demo.tsx",
	"components/example-screen.tsx",
	"components/auth-demo.tsx",
];

/**
 * Shell parts of the dashboard layout the preview leaves out, with why.
 * Everything else the layout renders from `../components/` must be on
 * `/design`.
 */
const NOT_IN_PREVIEW: Record<string, string> = {
	ErrorToast: "a toast for the `?error=` query param — nothing to show",
	ImpersonationBanner: "only shown while an admin impersonates a user",
};

/** The auth forms of `/auth/sign-in`, `/auth/sign-up` and `/auth/forgot-password`. */
const AUTH_FORMS: Record<string, string> = {
	AuthSignIn: "@/modules/auth/components/auth-sign-in",
	AuthSignUp: "@/modules/auth/components/auth-sign-up",
	AuthForgotPassword: "@/modules/auth/components/auth-forgot-password",
};

/** `@fuutu/ui` parts only a copy of the app sidebar or auth card would import. */
const COPY_MARKERS = [
	"Sidebar",
	"SidebarHeader",
	"SidebarContent",
	"SidebarFooter",
	"AuthCard",
];

/** Shell components that must take the route from the preview when inside one. */
const ROUTE_AWARE = [
	"sidebar.tsx",
	"nav-main.tsx",
	"nav-group.tsx",
	"nav-user.tsx",
	"org-switcher.tsx",
	"app-header.tsx",
];

function walk(dir: string, out: string[] = []): string[] {
	for (const name of readdirSync(dir)) {
		const full = join(dir, name);
		if (statSync(full).isDirectory()) walk(full, out);
		else if (/\.tsx?$/.test(name)) out.push(full);
	}
	return out;
}

const designSource = () =>
	walk(DESIGN_DIR)
		.map((file) => readFileSync(file, "utf8"))
		.join("\n");

function importsFrom(source: string, name: string, path: RegExp): boolean {
	for (const m of source.matchAll(
		/import\s+\{([^}]*)\}\s*from\s*["']([^"']+)["']/g,
	)) {
		const names = (m[1] ?? "").split(",").map((raw) => raw.trim());
		if (names.includes(name) && path.test(m[2] ?? "")) return true;
	}
	return false;
}

const renders = (source: string, name: string) =>
	new RegExp(`<${name}[\\s/>]`).test(source);

describe.skipIf(!existsSync(DESIGN_DIR))(
	"/design shows the real components",
	() => {
		it("the hand-made copies are gone", () => {
			for (const file of REMOVED_COPIES) {
				expect(existsSync(join(DESIGN_DIR, file)), file).toBe(false);
			}
		});

		it("renders every shell part the dashboard layout renders", () => {
			const layout = readFileSync(LAYOUT, "utf8");
			const shellParts = [
				...layout.matchAll(
					/import\s+\{\s*(\w+)\s*\}\s*from\s*["']\.\.\/components\/([\w-]+)["']/g,
				),
			]
				.filter(([, name]) => name && renders(layout, name))
				.map(([, name, file]) => ({
					name: name as string,
					file: file as string,
				}));
			expect(shellParts.map((part) => part.name)).toContain("AppSidebar");

			const source = designSource();
			for (const { name, file } of shellParts) {
				if (name in NOT_IN_PREVIEW) continue;
				expect(
					importsFrom(source, name, new RegExp(`^@app/components/${file}$`)),
					`/design must import the real ${name} from @app/components/${file}`,
				).toBe(true);
				expect(renders(source, name), `/design must render <${name} />`).toBe(
					true,
				);
			}
			for (const name of Object.keys(NOT_IN_PREVIEW)) {
				expect(renders(layout, name), `${name} left the layout`).toBe(true);
			}
		});

		it("renders the real auth forms", () => {
			const source = designSource();
			for (const [name, path] of Object.entries(AUTH_FORMS)) {
				expect(
					importsFrom(source, name, new RegExp(`^${path}$`)),
					`/design must import the real ${name} from ${path}`,
				).toBe(true);
				expect(renders(source, name), `/design must render <${name} />`).toBe(
					true,
				);
			}
		});

		it("builds no copy of the app sidebar or the auth card", () => {
			const source = designSource();
			for (const name of COPY_MARKERS) {
				expect(
					importsFrom(source, name, /^@fuutu\/ui$/),
					`/design imports ${name}: show the real component instead of a copy`,
				).toBe(false);
			}
		});

		it("renders the real components inside an inert preview frame", () => {
			const source = designSource();
			expect(renders(source, "PreviewFrame")).toBe(true);
			expect(renders(source, "ShellPreviewProvider")).toBe(true);
			expect(source).toMatch(/<SidebarProvider[^>]*\bembedded\b/);
		});

		it("shell components read the preview's route, not the live one", () => {
			const context = readFileSync(
				join(COMPONENTS, "use-shell-context.ts"),
				"utf8",
			);
			expect(context).toMatch(/useShellPathname\(\)/);
			expect(context).not.toMatch(/\busePathname\(\)/);
			for (const file of ROUTE_AWARE) {
				const source = readFileSync(join(COMPONENTS, file), "utf8");
				// useShellContext() reads the route through useShellPathname().
				expect(
					source,
					`${file} must use useShellPathname() or useShellContext()`,
				).toMatch(/useShell(?:Pathname|Context)\(\)/);
				expect(source, `${file} must not call usePathname()`).not.toMatch(
					/\busePathname\(\)/,
				);
			}
		});
	},
);
