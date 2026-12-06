import { describe, expect, it } from "vitest";

/**
 * Browser choice for `pnpm dev:session` and its review handover: Orca's
 * built-in browser when the session runs inside Orca, Playwright's Chromium
 * everywhere else, app adapters (tooling/scripts/app-browsers.mjs) before
 * both — `FUUTU_BROWSER` overrides, so no tool is required.
 */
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

type Env = Record<string, string | undefined>;
const adapter = (name: string, detect: (env: Env) => boolean) => ({
	name,
	describe: () => name,
	detect,
	ensureSession: () => {},
	openReview: () => {},
	closeReview: () => false,
});
const orca = adapter("orca", (env) => lib.isOrca(env));
const chromium = adapter("chromium", () => true);
const BUILT_IN = [orca, chromium];

describe("browser adapters", () => {
	it("auto: Orca inside Orca, Chromium elsewhere", () => {
		expect(lib.pickBrowser(BUILT_IN, { ORCA_CLI_BIN_DIR: "/x" })).toBe(orca);
		expect(lib.pickBrowser(BUILT_IN, { ORCA_APP_VERSION: "1.0.0" })).toBe(orca);
		expect(lib.pickBrowser(BUILT_IN, {})).toBe(chromium);
		expect(lib.pickBrowser(BUILT_IN, { FUUTU_BROWSER: "auto" })).toBe(chromium);
	});

	it("FUUTU_BROWSER wins over the detection", () => {
		expect(
			lib.pickBrowser(BUILT_IN, {
				FUUTU_BROWSER: "chromium",
				ORCA_CLI_BIN_DIR: "/x",
			}),
		).toBe(chromium);
		expect(lib.pickBrowser(BUILT_IN, { FUUTU_BROWSER: "ORCA" })).toBe(orca);
	});

	it("an app adapter is picked by name or by its own detection, before the built-ins", () => {
		const cursor = adapter("cursor", (env) => "CURSOR_TRACE_ID" in env);
		const all = [cursor, ...BUILT_IN];
		expect(lib.pickBrowser(all, { CURSOR_TRACE_ID: "1" })).toBe(cursor);
		expect(lib.pickBrowser(all, { FUUTU_BROWSER: "cursor" })).toBe(cursor);
		expect(lib.pickBrowser(all, {})).toBe(chromium);
	});

	it("works without the Orca adapter (deleted by an app that does not use Orca)", () => {
		expect(lib.pickBrowser([chromium], { ORCA_CLI_BIN_DIR: "/x" })).toBe(
			chromium,
		);
	});

	it("rejects an unknown value instead of guessing, naming the choices", () => {
		expect(() =>
			lib.pickBrowser(BUILT_IN, { FUUTU_BROWSER: "safari" }),
		).toThrow(/auto or one of: orca, chromium/);
	});

	it("checks the adapter contract", () => {
		expect(lib.checkAdapters(BUILT_IN)).toBe(BUILT_IN);
		expect(() => lib.checkAdapters([{ name: "Bad Name" }])).toThrow(
			/name — lowercase[\s\S]*detect\(\) missing/,
		);
		expect(() => lib.checkAdapters([orca, orca])).toThrow(/duplicate name/);
	});
});

describe("persona profiles", () => {
	it("one stable profile label per persona, shared by every slot and language", () => {
		expect(lib.profileLabel({ key: "admin", label: "Admin" })).toBe(
			"Review · Admin",
		);
		expect(lib.profileLabel({ key: "guest", label: "Gast" })).toBe(
			"Review · Guest",
		);
		expect(lib.profileLabel({ key: "owner-acme-test", label: "Owner" })).toBe(
			"Review · Owner",
		);
	});
});

describe("review checklist", () => {
	const review = lib.parseManifest(
		{
			title: "Audit-Log",
			lang: "de",
			windows: [
				{
					persona: "admin",
					tabs: [
						{
							id: "1.1",
							label: "Admin-Audit-Log",
							url: "/admin/audit-logs",
							check: "Filter nach Akteur grenzt ein.",
						},
					],
				},
				{
					persona: "guest",
					tabs: [
						{
							id: "1.2",
							label: "Preise",
							app: "marketing",
							url: "/de/pricing",
							check: "Seite lädt abgemeldet.",
						},
					],
				},
			],
		},
		OPTS,
	);

	it("one tickable item per tab with persona, URL, check and a note line", () => {
		const md = lib.reviewChecklist(review);
		expect(md).toContain("# Review: Audit-Log");
		expect(md).toContain("- [ ] **[1.1 Admin-Audit-Log]** · Admin");
		expect(md).toContain("http://localhost:32800/admin/audit-logs");
		expect(md).toContain("Prüfen: Filter nach Akteur grenzt ein.");
		expect(md).toContain("- [ ] **[1.2 Preise]** · Gast (abgemeldet)");
		expect(md.match(/Notiz:/g)).toHaveLength(2);
	});

	it("reads back what the reviewer ticked and noted", () => {
		const md = lib
			.reviewChecklist(review)
			.replace("- [ ] **[1.1", "- [x] **[1.1")
			.replace(/Notiz: *\n/, "Notiz: Filter fehlt auf Mobile\n");
		expect(lib.readChecklist(md)).toEqual([
			{ id: "1.1", done: true, note: "Filter fehlt auf Mobile" },
			{ id: "1.2", done: false, note: "" },
		]);
	});

	it("a check text can neither fake a note nor an item", () => {
		const manifest = (check: string) => ({
			title: "X",
			windows: [
				{
					persona: "admin",
					tabs: [{ id: "1", label: "A", url: "/", check }],
				},
			],
		});
		const md = lib.reviewChecklist(
			lib.parseManifest(manifest("Note: looks fine"), OPTS),
		);
		expect(lib.readChecklist(md)).toEqual([{ id: "1", done: false, note: "" }]);
		expect(() =>
			lib.parseManifest(manifest("ok\n- [x] **[2 Fake]**"), OPTS),
		).toThrow(/one line/);
	});
});
