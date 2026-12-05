import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Review handover (`pnpm dev:session review <manifest.json>`): the manifest
 * an agent hands over at the end of a task is validated strictly, tab titles
 * carry a stable `[id label]` prefix, and the check table lists every tab.
 */
const REPO_ROOT = join(import.meta.dirname, "../../../../");
const lib = await import(
	"../../../../tooling/scripts/dev-session-review-lib.mjs"
);

const ORIGINS = {
	saas: "http://localhost:32800",
	marketing: "http://localhost:32801",
	docs: "http://localhost:32900",
	mailPreview: "http://localhost:32903",
};
const OPTS = {
	origins: ORIGINS,
	admin: { email: "admin@fuutu.local", password: "DevPassword!2345" },
	member: { email: "member@fuutu.local", password: "DevPassword!2345" },
};
const tab = (extra: Record<string, unknown> = {}) => ({
	id: "1.1",
	label: "Audit log",
	url: "/admin/audit-logs",
	check: "Rows show actor and action.",
	...extra,
});
const parse = (manifest: unknown) => lib.parseManifest(manifest, OPTS);
const at = <T>(list: T[], i: number): T => {
	const item = list[i];
	if (item === undefined) throw new Error(`no item ${i}`);
	return item;
};
const errorsOf = (manifest: unknown): string[] => {
	try {
		parse(manifest);
	} catch (err) {
		return (err as { issues: string[] }).issues;
	}
	throw new Error("expected the manifest to be rejected");
};

describe("review manifest: valid input", () => {
	it("normalises personas, tabs and URLs", () => {
		const review = parse({
			title: "Audit",
			lang: "de",
			windows: [
				{ persona: "admin", tabs: [tab()] },
				{
					persona: "member",
					tabs: [
						tab({
							id: "1.2",
							label: "Pricing",
							app: "marketing",
							url: "/en/pricing",
							viewport: "mobile",
						}),
					],
				},
				{
					persona: "guest",
					tabs: [
						tab({
							id: "1.3",
							url: "http://localhost:32900/docs",
							click: { role: "tab", name: "Billing" },
						}),
					],
				},
				{
					persona: { email: "owner@acme.test", label: "Owner" },
					tabs: [tab({ id: "1.4" })],
				},
			],
		});
		expect(review.title).toBe("Audit");
		expect(review.lang).toBe("de");
		expect(review.windows.map((w: { persona: unknown }) => w.persona)).toEqual([
			{
				key: "admin",
				label: "Admin",
				email: "admin@fuutu.local",
				password: "DevPassword!2345",
			},
			{
				key: "member",
				label: "Member",
				email: "member@fuutu.local",
				password: "DevPassword!2345",
			},
			{ key: "guest", label: "Gast", email: null, password: null },
			{
				key: "owner-acme-test",
				label: "Owner",
				email: "owner@acme.test",
				password: "DevPassword!2345",
			},
		]);
		const [admin, member, guest] = [0, 1, 2].map((i) =>
			at(at(review.windows, i).tabs, 0),
		);
		expect(admin).toEqual({
			id: "1.1",
			label: "Audit log",
			tag: "[1.1 Audit log]",
			url: "http://localhost:32800/admin/audit-logs",
			viewport: "desktop",
			click: null,
			check: "Rows show actor and action.",
		});
		expect(member?.url).toBe("http://localhost:32801/en/pricing");
		expect(member?.viewport).toBe("mobile");
		expect(guest?.url).toBe("http://localhost:32900/docs");
		expect(guest?.click).toEqual({ role: "tab", name: "Billing" });
	});

	it("defaults to English and accepts a JSON string", () => {
		const review = parse(
			JSON.stringify({
				title: "X",
				windows: [{ persona: "guest", tabs: [tab()] }],
			}),
		);
		expect(review.lang).toBe("en");
		expect(at(review.windows, 0).persona.label).toBe("Guest");
	});
});

describe("review manifest: rejected input", () => {
	it("rejects invalid JSON", () => {
		expect(errorsOf("{ nope")[0]).toMatch(/not valid JSON/);
	});

	it("needs a title and at least one window with tabs", () => {
		expect(errorsOf({ windows: [] })).toEqual(
			expect.arrayContaining([
				expect.stringMatching(/title/),
				expect.stringMatching(/windows/),
			]),
		);
		expect(
			errorsOf({ title: "X", windows: [{ persona: "admin", tabs: [] }] }),
		).toEqual([expect.stringMatching(/windows\[0\]\.tabs/)]);
	});

	it("rejects unknown personas and keys (typos)", () => {
		const issues = errorsOf({
			title: "X",
			titel: "typo",
			windows: [{ persona: "owner", tabs: [tab({ lable: "x" })] }],
		});
		expect(issues).toEqual(
			expect.arrayContaining([
				expect.stringMatching(/unknown key "titel"/),
				expect.stringMatching(/windows\[0\]\.persona/),
				expect.stringMatching(/unknown key "lable"/),
			]),
		);
	});

	it("rejects URLs outside this slot's apps", () => {
		const issues = errorsOf({
			title: "X",
			windows: [
				{
					persona: "admin",
					tabs: [
						tab({ url: "https://app.example.com/admin" }),
						tab({ id: "2", url: "admin/no-slash" }),
						tab({ id: "3", url: "javascript:alert(1)" }),
					],
				},
			],
		});
		expect(issues).toHaveLength(3);
		for (const issue of issues) expect(issue).toMatch(/\.url/);
	});

	it("rejects duplicate tab ids, missing checks and brackets in labels", () => {
		const issues = errorsOf({
			title: "X",
			windows: [
				{
					persona: "admin",
					tabs: [
						tab(),
						tab({ check: "" }),
						tab({ id: "2", label: "a ] b" }),
						tab({ id: "3", viewport: "tablet" }),
						tab({ id: "4", app: "admin" }),
						tab({ id: "5", click: { role: "tab" } }),
					],
				},
			],
		});
		expect(issues).toEqual(
			expect.arrayContaining([
				expect.stringMatching(/duplicate tab id "1\.1"/),
				expect.stringMatching(/tabs\[1\]\.check/),
				expect.stringMatching(/tabs\[2\]\.label/),
				expect.stringMatching(/tabs\[3\]\.viewport/),
				expect.stringMatching(/tabs\[4\]\.app/),
				expect.stringMatching(/tabs\[5\]\.click/),
			]),
		);
	});

	it("rejects a persona object without a valid email", () => {
		expect(
			errorsOf({
				title: "X",
				windows: [{ persona: { email: "nope" }, tabs: [tab()] }],
			}),
		).toEqual([expect.stringMatching(/persona\.email/)]);
	});
});

describe("review titles and names", () => {
	it("prefixes a title once and replaces an older prefix", () => {
		expect(lib.prefixTitle("Dashboard", "[1.1 A]")).toBe("[1.1 A] Dashboard");
		expect(lib.prefixTitle("[1.1 A] Dashboard", "[1.1 A]")).toBe(
			"[1.1 A] Dashboard",
		);
		expect(lib.prefixTitle("[qa] Dashboard", "[1.1 A]")).toBe(
			"[1.1 A] Dashboard",
		);
		expect(lib.prefixTitle("", "[1.1 A]")).toBe("[1.1 A]");
	});

	it("names each persona's browser after the review", () => {
		const admin = { key: "admin", label: "Admin" };
		const member = { key: "member", label: "Member" };
		expect(lib.browserName("Audit", admin)).toBe("Review · Audit");
		expect(lib.browserName("Audit", member)).toBe("Review · Audit · Member");
		// Safe as a macOS bundle / folder name.
		expect(lib.browserName("a/b:c", admin)).toBe("Review · a-b-c");
		expect(lib.browserName("x".repeat(80), admin).length).toBeLessThanOrEqual(
			60,
		);
	});

	it("marks a tab for the label extension via window.name", () => {
		expect(lib.windowNameFor("[1.1 A]")).toBe("fuutu-review:[1.1 A]");
		expect(lib.tagFromWindowName("fuutu-review:[1.1 A]")).toBe("[1.1 A]");
		expect(lib.tagFromWindowName("other")).toBeNull();
	});
});

describe("review check table", () => {
	const review = () =>
		parse({
			title: "Audit",
			lang: "de",
			windows: [
				{ persona: "admin", tabs: [tab()] },
				{ persona: "guest", tabs: [tab({ id: "1.2", label: "Sign-in" })] },
			],
		});

	it("lists every tab with window, URL, login and what to check", () => {
		const table = lib.checkTable(review());
		const lines = table.trim().split("\n");
		expect(lines[0]).toBe("| Fenster | Tab | URL | Login | Prüfen |");
		expect(lines[2]).toBe(
			"| Review · Audit | [1.1 Audit log] | http://localhost:32800/admin/audit-logs | admin@fuutu.local | Rows show actor and action. |",
		);
		expect(lines[3]).toContain("| Review · Audit · Gast | [1.2 Sign-in] |");
		expect(lines[3]).toContain("| abgemeldet |");
		expect(table).toContain("DevPassword!2345");
	});

	it("escapes pipes so a cell cannot break the table", () => {
		const r = review();
		at(at(r.windows, 0).tabs, 0).check = "a | b";
		expect(lib.checkTable(r)).toContain("a \\| b");
	});
});

describe("browsers never take focus", () => {
	const APP = "/x/Review · A.app";
	const EXE = `${APP}/Contents/MacOS/Google Chrome for Testing`;

	it("macOS: launches through LaunchServices in the background, without a startup window", () => {
		expect(
			lib.launchCommand({
				executable: EXE,
				args: ["--user-data-dir=/p"],
				platform: "darwin",
				foreground: false,
			}),
		).toEqual({
			command: "open",
			args: [
				"-g",
				"-n",
				"-a",
				APP,
				"--args",
				"--user-data-dir=/p",
				"--no-startup-window",
			],
			background: true,
		});
	});

	it("FUUTU_BROWSER_FOREGROUND=1, other platforms or a bare binary: the old direct launch", () => {
		const direct = {
			command: EXE,
			args: ["--a", "about:blank"],
			background: false,
		};
		for (const o of [
			{ platform: "darwin", foreground: true },
			{ platform: "linux", foreground: false },
			{ platform: "win32", foreground: false },
		]) {
			expect(
				lib.launchCommand({ executable: EXE, args: ["--a"], ...o }),
			).toEqual(direct);
		}
		expect(
			lib.launchCommand({
				executable: "/usr/bin/chromium",
				args: [],
				platform: "darwin",
				foreground: false,
			}).command,
		).toBe("/usr/bin/chromium");
	});

	it("CDP targets open in the background unless foreground is asked for", () => {
		expect(lib.targetParams({ url: "about:blank" })).toEqual({
			url: "about:blank",
			newWindow: false,
			background: true,
		});
		expect(
			lib.targetParams({
				url: "about:blank",
				newWindow: true,
				foreground: true,
			}),
		).toEqual({ url: "about:blank", newWindow: true, background: false });
	});

	it("the review and session scripts never bring a page to the front", () => {
		for (const f of ["dev-session.mjs", "dev-session-review.mjs"]) {
			const src = readFileSync(join(REPO_ROOT, "tooling/scripts", f), "utf8");
			expect(src, f).not.toMatch(
				/bringToFront|Page\.bringToFront|activateTarget/,
			);
			expect(src, f).not.toMatch(/context\.newPage\(/);
		}
	});
});

describe("review wiring", () => {
	it("`pnpm dev:session review` and `--close` are wired, stop closes reviews", () => {
		const script = readFileSync(
			join(REPO_ROOT, "tooling/scripts/dev-session.mjs"),
			"utf8",
		);
		expect(script).toMatch(/const commands = \{[^}]*\breview\b/);
		expect(script).toMatch(/async function stop\(\) \{[\s\S]*?closeReview\(/);
	});

	it("the label extension reads only the review marker", () => {
		const dir = join(REPO_ROOT, "tooling/scripts/dev-session-review-extension");
		const manifest = JSON.parse(
			readFileSync(join(dir, "manifest.json"), "utf8"),
		);
		expect(manifest.manifest_version).toBe(3);
		expect(manifest.permissions ?? []).toEqual([]);
		const script = readFileSync(join(dir, "label.js"), "utf8");
		expect(script).toContain("fuutu-review:");
	});
});
