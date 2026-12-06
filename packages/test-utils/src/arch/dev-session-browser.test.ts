import { describe, expect, it } from "vitest";

/**
 * Browser choice for `pnpm dev:session` and its review handover: Orca's
 * built-in browser when the session runs inside Orca, Playwright's Chromium
 * everywhere else — `FUUTU_BROWSER` overrides either way, so no tool is
 * required.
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

describe("browser target", () => {
	it("auto: Orca inside Orca, Chromium elsewhere", () => {
		expect(lib.browserTarget({ ORCA_CLI_BIN_DIR: "/x" })).toBe("orca");
		expect(lib.browserTarget({ ORCA_APP_VERSION: "1.0.0" })).toBe("orca");
		expect(lib.browserTarget({})).toBe("chromium");
		expect(lib.browserTarget({ FUUTU_BROWSER: "auto" })).toBe("chromium");
	});

	it("FUUTU_BROWSER wins over the detection", () => {
		expect(
			lib.browserTarget({ FUUTU_BROWSER: "chromium", ORCA_CLI_BIN_DIR: "/x" }),
		).toBe("chromium");
		expect(lib.browserTarget({ FUUTU_BROWSER: "orca" })).toBe("orca");
		expect(lib.browserTarget({ FUUTU_BROWSER: "ORCA" })).toBe("orca");
	});

	it("rejects an unknown value instead of guessing", () => {
		expect(() => lib.browserTarget({ FUUTU_BROWSER: "safari" })).toThrow(
			/FUUTU_BROWSER/,
		);
	});
});

describe("persona profiles", () => {
	it("one stable profile label per persona, shared by every slot", () => {
		expect(lib.profileLabel({ key: "admin", label: "Admin" })).toBe(
			"Fuutu · Admin",
		);
		expect(lib.profileLabel({ key: "guest", label: "Gast" })).toBe(
			"Fuutu · Gast",
		);
		expect(lib.profileLabel({ key: "owner-acme-test", label: "Owner" })).toBe(
			"Fuutu · Owner",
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
		expect(md).toContain("Filter nach Akteur grenzt ein.");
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
});
