import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * Orca browser adapter (tooling/scripts/dev-session-orca.mjs), against a
 * stubbed `orca` CLI: which commands a review sends, with which profile and
 * worktree, and how it closes again.
 */
const orcaLib = await import(
	"../../../../tooling/scripts/dev-session-orca.mjs"
);
const lib = await import(
	"../../../../tooling/scripts/dev-session-review-lib.mjs"
);

const SAAS = "http://localhost:32800";
const ORIGINS = {
	saas: SAAS,
	marketing: "http://localhost:32801",
	docs: "http://localhost:32900",
	mailPreview: "http://localhost:32903",
};
const LOGIN = { email: "admin@fuutu.local", password: "DevPassword!2345" };

type Call = string[];

/**
 * A fake Orca: profiles, tabs with URLs, and the calls it received. With
 * `opened: false` the worktree was never shown in Orca's window: its tabs
 * stay unloaded and page commands fail until `worktree activate`.
 */
function fakeOrca({ opened = true } = {}) {
	let active = opened;
	const calls: Call[] = [];
	const profiles: { id: string; label: string }[] = [];
	const pages = new Map<string, string>();
	const flag = (args: Call, name: string) => args[args.indexOf(name) + 1] ?? "";
	const reply = (result: unknown) => ({
		stdout: JSON.stringify({ ok: true, result }),
		stderr: "",
	});
	const runner = (raw: Call) => {
		const args = raw.filter((a) => a !== "--json");
		calls.push(args);
		const [cmd, sub] = args;
		if (cmd === "tab" && sub === "profile") {
			if (args[2] === "list") return reply({ profiles });
			const profile = {
				id: `p${profiles.length}`,
				label: flag(args, "--label"),
			};
			profiles.push(profile);
			return reply({ profile });
		}
		if (cmd === "tab" && sub === "create") {
			const id = `page${pages.size}`;
			pages.set(id, flag(args, "--url"));
			return reply({ browserPageId: id });
		}
		if (cmd === "tab" && sub === "list") {
			const tabs = [...pages].map(([browserPageId, url]) => ({
				browserPageId,
				url,
				loaded: active,
			}));
			return reply({ tabs });
		}
		if (cmd === "worktree" && sub === "activate") {
			active = true;
			return reply({});
		}
		const page = flag(args, "--page");
		if (args.includes("--page") && pages.has(page) && !active) {
			return {
				stdout: JSON.stringify({
					ok: false,
					error: {
						code: "browser_tab_not_found",
						message: `Browser page ${page} was not found`,
					},
				}),
				stderr: "",
			};
		}
		if (cmd === "goto") pages.set(flag(args, "--page"), flag(args, "--url"));
		if (cmd === "eval") {
			const expr = flag(args, "--expression");
			const url = pages.get(flag(args, "--page")) ?? "";
			let value: unknown = null;
			if (expr.includes("location.origin")) value = new URL(url).origin;
			else if (expr.includes("get-session"))
				value = { ok: true, status: 200, text: "null" };
			else if (expr.includes("sign-in/email"))
				value = { ok: true, status: 200, text: "{}" };
			else if (expr.includes("window.name")) value = "title";
			return reply({ result: JSON.stringify(value) });
		}
		if (cmd === "worktree" && sub === "show")
			return reply({ worktree: { workspaceStatus: "in-review" } });
		return reply({});
	};
	return { runner, calls, profiles, pages };
}

const review = lib.parseManifest(
	{
		title: "Audit",
		windows: [
			{
				persona: "admin",
				tabs: [
					{ id: "1", label: "Admin", url: "/admin", check: "Admin sees it." },
				],
			},
			{
				persona: "member",
				tabs: [
					{ id: "2", label: "Member", url: "/admin", check: "Denied." },
					{
						id: "3",
						label: "Mobile",
						url: "/dashboard",
						viewport: "mobile",
						check: "Fits.",
					},
				],
			},
			{
				persona: "guest",
				tabs: [{ id: "4", label: "Guest", url: "/admin", check: "Sign-in." }],
			},
		],
	},
	{
		origins: ORIGINS,
		admin: LOGIN,
		member: { email: "member@fuutu.local", password: LOGIN.password },
	},
);

afterEach(() => orcaLib.useOrcaRunner(null));

describe("Orca adapter", () => {
	it("is a complete BrowserAdapter, picked only inside Orca", () => {
		expect(lib.checkAdapters([orcaLib.orcaBrowser])).toHaveLength(1);
		expect(orcaLib.orcaBrowser.detect({ ORCA_APP_VERSION: "1" })).toBe(true);
		expect(orcaLib.orcaBrowser.detect({})).toBe(false);
	});

	it("opens one tab per item in the persona's profile, in this worktree, and closes them again", () => {
		const fake = fakeOrca();
		orcaLib.useOrcaRunner(fake.runner);
		const root = mkdtempSync(join(tmpdir(), "orca-review-"));
		const checklistPath = join(root, "review.md");
		const log = () => {};
		const ctx = {
			root,
			project: { name: "x", slot: 1, urls: ORIGINS, ports: {} },
			apps: [],
			login: LOGIN,
			checklistPath,
			seed: () => {},
			log,
		};
		orcaLib.openOrcaReview(review, ctx);

		expect(fake.profiles.map((p) => p.label)).toEqual([
			"Review · Admin",
			"Review · Member",
			"Review · Guest",
		]);
		const creates = fake.calls.filter(
			(c) => c[0] === "tab" && c[1] === "create",
		);
		expect(creates).toHaveLength(4);
		for (const c of creates) {
			expect(c[c.indexOf("--worktree") + 1]).toBe(`path:${root}`);
		}
		// Member's two tabs share one profile; the guest is never signed in.
		const profileOf = (c: Call) => c[c.indexOf("--profile") + 1];
		expect(profileOf(creates[1] ?? [])).toBe(profileOf(creates[2] ?? []));
		const signIns = fake.calls
			.filter((c) => c[0] === "eval")
			.map((c) => c[c.indexOf("--expression") + 1] ?? "")
			.filter((e) => e.includes("sign-in/email"));
		expect(signIns).toHaveLength(2);
		expect(signIns.join()).toContain("member@fuutu.local");
		expect(fake.calls.some((c) => c[0] === "set" && c[1] === "device")).toBe(
			true,
		);
		const open = fake.calls.find((c) => c[0] === "file" && c[1] === "open");
		expect(open).toEqual(
			expect.arrayContaining([checklistPath, "--focus", `path:${root}`]),
		);
		expect(
			fake.calls.find((c) => c[0] === "worktree" && c[1] === "set"),
		).toEqual(expect.arrayContaining(["--workspace-status", "in-review"]));

		const state = join(root, ".fuutu/session/review-orca.json");
		expect(JSON.parse(readFileSync(state, "utf8")).pages).toHaveLength(4);
		expect(orcaLib.closeOrcaReview(ctx)).toBe(true);
		const closes = fake.calls.filter((c) => c[0] === "tab" && c[1] === "close");
		expect(closes).toHaveLength(4);
		expect(fake.calls.at(-1)).toEqual(
			expect.arrayContaining(["--workspace-status", "in-progress", "--read"]),
		);
		expect(existsSync(state)).toBe(false);
		expect(orcaLib.closeOrcaReview(ctx)).toBe(false);
	});

	it("plans the review layout: checklist left, every tab of every persona in one right pane", () => {
		const plan = orcaLib.planOrcaReview(review);
		expect(plan.checklist).toBe("left");
		expect(plan.tabs.map((s) => s.tab.id)).toEqual(["1", "2", "3", "4"]);
		expect(new Set(plan.tabs.map((s) => s.split))).toEqual(new Set(["right"]));
		// Sign in once per persona — on its first tab only.
		expect(plan.tabs.map((s) => s.signIn)).toEqual([true, true, false, true]);
	});

	it("opens the checklist before the browser pane and splits every review tab right", () => {
		const fake = fakeOrca();
		orcaLib.useOrcaRunner(fake.runner);
		const root = mkdtempSync(join(tmpdir(), "orca-review-"));
		orcaLib.openOrcaReview(review, {
			root,
			project: { name: "x", slot: 1, urls: ORIGINS, ports: {} },
			apps: [],
			login: LOGIN,
			checklistPath: join(root, "review.md"),
			seed: () => {},
			log: () => {},
		});
		const isCreate = (c: Call) => c[0] === "tab" && c[1] === "create";
		const creates = fake.calls.filter(isCreate);
		for (const c of creates) {
			expect(c[c.indexOf("--split") + 1]).toBe("right");
			expect(c).not.toContain("--focus");
		}
		const fileOpen = fake.calls.findIndex(
			(c) => c[0] === "file" && c[1] === "open",
		);
		expect(fileOpen).toBeGreaterThanOrEqual(0);
		expect(fileOpen).toBeLessThan(fake.calls.findIndex(isCreate));
	});

	it("falls back to plain tabs on an Orca without tab create --split", () => {
		const fake = fakeOrca();
		const runner = (args: Call) =>
			args.includes("--split")
				? {
						stdout: JSON.stringify({
							ok: false,
							error: { message: "Unknown flag: --split" },
						}),
					}
				: fake.runner(args);
		orcaLib.useOrcaRunner(runner);
		const root = mkdtempSync(join(tmpdir(), "orca-review-"));
		orcaLib.openOrcaReview(review, {
			root,
			project: { name: "x", slot: 1, urls: ORIGINS, ports: {} },
			apps: [],
			login: LOGIN,
			checklistPath: join(root, "review.md"),
			seed: () => {},
			log: () => {},
		});
		expect(fake.pages.size).toBe(4);
	});

	const APPS = [
		{ name: "Marketing", url: ORIGINS.marketing, port: 32801 },
		{ name: "Docs", url: `${ORIGINS.docs}/docs`, port: 32900 },
		{ name: "SaaS", url: `${SAAS}/dashboard`, port: 32800 },
	];

	it("keeps one session tab per app and closes the duplicates (5 tabs -> keep 3, close 2)", () => {
		const tabs = [
			{ browserPageId: "m1", url: `${ORIGINS.marketing}/de` },
			{ browserPageId: "d1", url: `${ORIGINS.docs}/de/docs` },
			{ browserPageId: "d2", url: `${ORIGINS.docs}/de/docs` },
			{ browserPageId: "s1", url: `${SAAS}/dashboard` },
			{ browserPageId: "s2", url: `${SAAS}/auth/sign-in` },
		];
		const plan = orcaLib.planSessionTabs({
			apps: APPS,
			tabs,
			known: { SaaS: "s2" },
		});
		// The remembered tab wins; otherwise the first one on the app's origin.
		expect(plan.keep).toEqual({ Marketing: "m1", Docs: "d1", SaaS: "s2" });
		expect(plan.close.sort()).toEqual(["d2", "s1"]);
	});

	it("re-run with a review open: reuses the session set, never touches review tabs", () => {
		const tabs = [
			{ browserPageId: "m1", url: `${ORIGINS.marketing}/de` },
			{ browserPageId: "d1", url: `${ORIGINS.docs}/docs` },
			{ browserPageId: "s1", url: `${SAAS}/dashboard` },
			{ browserPageId: "r1", url: `${SAAS}/dashboard`, title: "[1 Admin] x" },
			{ browserPageId: "r2", url: `${SAAS}/settings`, title: "Loading" },
		];
		const known = { Marketing: "m1", Docs: "d1", SaaS: "s1" };
		const plan = orcaLib.planSessionTabs({
			apps: APPS,
			tabs,
			known,
			reviewPages: ["r1", "r2"],
		});
		expect(plan).toEqual({ keep: known, close: [] });
		// Nothing open yet: open all three.
		expect(orcaLib.planSessionTabs({ apps: APPS, tabs: [] }).keep).toEqual({
			Marketing: null,
			Docs: null,
			SaaS: null,
		});
	});

	it("takes only tabs of the session profile: another persona's tab is neither adopted nor closed", () => {
		// A Member tab on the SaaS origin that is not (yet) in the review state
		// and not labelled — opened by hand, or left by an aborted review.
		const tabs = [
			{ browserPageId: "m1", url: `${ORIGINS.marketing}/de`, profileId: "pA" },
			{ browserPageId: "d1", url: `${ORIGINS.docs}/docs`, profileId: "pA" },
			{ browserPageId: "x1", url: `${SAAS}/dashboard`, profileId: "pM" },
			{ browserPageId: "s1", url: `${SAAS}/dashboard`, profileId: "pA" },
		];
		const plan = orcaLib.planSessionTabs({ apps: APPS, tabs, profile: "pA" });
		expect(plan).toEqual({
			keep: { Marketing: "m1", Docs: "d1", SaaS: "s1" },
			close: [],
		});
		// Only the Member tab on the origin: open a new admin tab, keep it.
		expect(
			orcaLib.planSessionTabs({
				apps: APPS,
				tabs: tabs.filter((t) => t.browserPageId !== "s1"),
				profile: "pA",
			}),
		).toEqual({
			keep: { Marketing: "m1", Docs: "d1", SaaS: null },
			close: [],
		});
	});

	it("ensureOrcaSession closes duplicates and opens no second set", () => {
		const fake = fakeOrca();
		orcaLib.useOrcaRunner(fake.runner);
		const root = mkdtempSync(join(tmpdir(), "orca-session-"));
		const ctx = {
			root,
			project: { name: "x", slot: 1, urls: ORIGINS, ports: {} },
			apps: APPS,
			login: LOGIN,
			checklistPath: join(root, "review.md"),
			seed: () => {},
			log: () => {},
		};
		orcaLib.ensureOrcaSession(ctx);
		fake.pages.set("dup", `${ORIGINS.docs}/docs`);
		orcaLib.ensureOrcaSession(ctx);
		const creates = fake.calls.filter(
			(c) => c[0] === "tab" && c[1] === "create",
		);
		expect(creates).toHaveLength(3);
		expect(
			fake.calls.filter((c) => c[0] === "tab" && c[1] === "close"),
		).toEqual([["tab", "close", "--page", "dup"]]);
	});

	it("activates a worktree Orca never showed, so its tabs load (once per run)", () => {
		const fake = fakeOrca({ opened: false });
		orcaLib.useOrcaRunner(fake.runner);
		const root = mkdtempSync(join(tmpdir(), "orca-review-"));
		orcaLib.openOrcaReview(review, {
			root,
			project: { name: "x", slot: 1, urls: ORIGINS, ports: {} },
			apps: [],
			login: LOGIN,
			checklistPath: join(root, "review.md"),
			seed: () => {},
			log: () => {},
		});
		const activations = fake.calls.filter(
			(c) => c[0] === "worktree" && c[1] === "activate",
		);
		expect(activations).toEqual([
			["worktree", "activate", "--worktree", `path:${root}`],
		]);
		const firstEval = fake.calls.findIndex((c) => c[0] === "eval");
		expect(fake.calls.indexOf(activations[0] ?? [])).toBeLessThan(firstEval);
	});

	it("names a missing or hanging CLI", () => {
		orcaLib.useOrcaRunner(() => ({
			error: Object.assign(new Error("spawn orca ENOENT"), { code: "ENOENT" }),
		}));
		expect(() => orcaLib.orca(["tab", "list"])).toThrow(
			/orca CLI not available/,
		);
		orcaLib.useOrcaRunner(() => ({
			error: Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }),
		}));
		expect(() => orcaLib.orca(["tab", "list"])).toThrow(/is Orca running/);
	});
});
