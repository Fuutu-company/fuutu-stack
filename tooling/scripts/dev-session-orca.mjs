/**
 * Orca adapter for `pnpm dev:session` — used when the session runs inside
 * Orca (or `FUUTU_BROWSER=orca`, see browserTarget in
 * dev-session-review-lib.mjs). Instead of separate Chromium apps, everything
 * opens as tabs of Orca's built-in browser in this worktree:
 *
 * - session tabs (Marketing, Docs, SaaS as the dev admin),
 * - review tabs, one per manifest item, each in the persona's Orca browser
 *   profile ("Fuutu · Admin", "Fuutu · Member", "Fuutu · Gast" — isolated
 *   cookie jars, shared by every slot because auth cookies carry the slot),
 * - the review checklist (`.fuutu/session/review.md`) as a file tab, and the
 *   worktree moves to "In review" on the Orca board.
 *
 * All calls go through the `orca` CLI; nothing here is needed without Orca.
 */
import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
	checkTable,
	parseManifest,
	profileLabel,
	readChecklist,
	reviewChecklist,
	windowNameFor,
} from "./dev-session-review-lib.mjs";

const DEVICE_MOBILE = "iPhone 15";

/** Runs `orca … --json` and returns `result`; throws with Orca's message. */
export function orca(args) {
	const res = spawnSync("orca", [...args, "--json"], {
		encoding: "utf8",
		maxBuffer: 16 * 1024 * 1024,
	});
	if (res.error)
		throw new Error(`orca CLI not available (${res.error.message})`);
	let out;
	try {
		out = JSON.parse(res.stdout);
	} catch {
		throw new Error(
			`orca ${args[0]} ${args[1] ?? ""}: ${(res.stderr || res.stdout).trim().split("\n")[0]}`,
		);
	}
	if (!out.ok) {
		throw new Error(
			`orca ${args[0]} ${args[1] ?? ""}: ${out.error?.message ?? "failed"}`,
		);
	}
	return out.result;
}

const worktreeOf = (root) => `path:${root}`;

/** Evaluates `expression` (may return a promise) in a page; returns parsed JSON. */
function evaluate(page, expression) {
	const result = orca([
		"eval",
		"--page",
		page,
		"--expression",
		`Promise.resolve(${expression}).then((v) => JSON.stringify(v ?? null))`,
	]);
	const raw = result?.result;
	try {
		return typeof raw === "string" ? JSON.parse(raw) : raw;
	} catch {
		return raw;
	}
}

const settle = (page) => {
	try {
		orca(["wait", "--page", page, "--load", "load"]);
	} catch {}
};

const pause = (ms) =>
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Waits until the page shows a document of the app (a dev server's first
 * compile can take a while; an early load lands on Chromium's error page,
 * which gets reloaded).
 */
function ready(page, url, timeoutMs = 180_000) {
	const origin = new URL(url).origin;
	const end = Date.now() + timeoutMs;
	while (Date.now() < end) {
		settle(page);
		let here = null;
		try {
			here = evaluate(page, "location.origin");
		} catch {}
		if (here === origin) return true;
		pause(2000);
		try {
			orca(["goto", "--page", page, "--url", url]);
		} catch {}
	}
	return false;
}

function goto(page, url) {
	try {
		orca(["goto", "--page", page, "--url", url]);
	} catch {}
	ready(page, url);
}

/** The persona's isolated Orca browser profile — created once, then reused. */
export function ensureProfile(persona) {
	const label = profileLabel(persona);
	const { profiles } = orca(["tab", "profile", "list"]);
	const found = profiles.find((p) => p.label === label);
	if (found) return found.id;
	return orca([
		"tab",
		"profile",
		"create",
		"--label",
		label,
		"--scope",
		"isolated",
	]).profile.id;
}

function createTab(root, url, profile) {
	return orca([
		"tab",
		"create",
		"--url",
		url,
		"--worktree",
		worktreeOf(root),
		"--profile",
		profile,
	]).browserPageId;
}

/** Signs the persona in through Better Auth (or out, for a guest). The page must be on the SaaS origin. */
function authenticate(page, persona, seed) {
	const call = (path, body) =>
		evaluate(
			page,
			`fetch(${JSON.stringify(path)}, { method: ${body ? '"POST"' : '"GET"'}, credentials: "include", headers: ${body ? '{ "content-type": "application/json" }' : "{}"}, body: ${body ? JSON.stringify(JSON.stringify(body)) : "undefined"} }).then(async (r) => ({ ok: r.ok, status: r.status, text: await r.text() }))`,
		);
	const current = call("/api/auth/get-session");
	let email = null;
	try {
		email = JSON.parse(current?.text || "null")?.user?.email ?? null;
	} catch {}
	if (email === persona.email) return true;
	if (email) call("/api/auth/sign-out", {});
	if (!persona.email) return true;
	const signIn = () =>
		call("/api/auth/sign-in/email", {
			email: persona.email,
			password: persona.password,
		});
	let res = signIn();
	if (!res?.ok && res?.status === 401) {
		seed();
		res = signIn();
	}
	return Boolean(res?.ok);
}

/** `[id label] …` title that survives client-side navigation; `window.name` marks the tab. */
function label(page, tag) {
	evaluate(
		page,
		`(() => {
			window.name = ${JSON.stringify(windowNameFor(tag))};
			const tag = ${JSON.stringify(tag)};
			const apply = () => {
				if (document.title.startsWith(tag)) return;
				const rest = document.title.replace(/^\\[[^\\]]*\\]\\s*/, "");
				document.title = rest ? tag + " " + rest : tag;
			};
			apply();
			setInterval(apply, 500);
			return document.title;
		})()`,
	);
}

/** Clicks the first element with this ARIA role and accessible name. */
function clickByRole(page, { role, name }) {
	return evaluate(
		page,
		`(() => {
			const role = ${JSON.stringify(role)}, name = ${JSON.stringify(name)};
			const implicit = { button: "button", link: "a[href]", tab: "[role=tab]", checkbox: "input[type=checkbox]", menuitem: "[role=menuitem]" };
			const sel = "[role=" + role + "]" + (implicit[role] ? ", " + implicit[role] : "");
			const el = [...document.querySelectorAll(sel)].find((e) => (e.getAttribute("aria-label") || e.textContent || "").trim() === name);
			if (!el) return false;
			el.click();
			return true;
		})()`,
	);
}

/* ------------------------------------------------------------------ */
/* Session tabs                                                        */
/* ------------------------------------------------------------------ */

/** Marketing, Docs and SaaS (signed in as the dev admin) as tabs of this worktree. */
export function ensureOrcaSession({ root, apps, login, seed, log }) {
	const admin = { key: "admin", label: "Admin", ...login };
	const profile = ensureProfile(admin);
	const { tabs } = orca(["tab", "list", "--worktree", worktreeOf(root)]);
	for (const app of apps) {
		const origin = new URL(app.url).origin;
		const existing = tabs.find((t) => (t.url ?? "").startsWith(origin));
		const page = existing?.browserPageId ?? createTab(root, app.url, profile);
		if (!ready(page, app.url)) {
			log(`${app.name}: ${app.url} did not load in the Orca tab`);
			continue;
		}
		if (app.name === "SaaS") {
			if (authenticate(page, admin, seed)) {
				goto(page, app.url);
				log(`signed in as ${login.email} (Orca tab)`);
			} else
				log(`could not sign in as ${login.email} — sign in in the SaaS tab`);
		}
	}
	log("session tabs open in Orca's browser (this worktree)");
}

/* ------------------------------------------------------------------ */
/* Review                                                              */
/* ------------------------------------------------------------------ */

const stateFile = (root) => join(root, ".fuutu/session/review-state.json");
const checklistFile = (root) => join(root, ".fuutu/session/review.md");

/** Closes the Orca tabs of the last review in this worktree. */
export function closeOrcaReview({ root, log }) {
	const file = stateFile(root);
	if (!existsSync(file)) return false;
	const state = JSON.parse(readFileSync(file, "utf8"));
	if (state.target !== "orca") return false;
	for (const page of state.pages ?? []) {
		try {
			orca(["tab", "close", "--page", page]);
		} catch {}
	}
	try {
		orca(["worktree", "set", "--worktree", worktreeOf(root), "--comment", ""]);
	} catch {}
	rmSync(file, { force: true });
	log(
		`closed review "${state.title}" (${(state.pages ?? []).length} Orca tab(s))`,
	);
	return true;
}

/** What the reviewer ticked and noted in `.fuutu/session/review.md`. */
export function readReview(root) {
	const file = checklistFile(root);
	return existsSync(file) ? readChecklist(readFileSync(file, "utf8")) : [];
}

/**
 * @param {string} manifestPath
 * @param {{ root: string, project: any, login: {email:string,password:string}, ensureSession: () => Promise<void>, seed: () => void, log: (m: string) => void }} ctx
 */
export async function runOrcaReview(manifestPath, ctx) {
	const { root, project, login, log } = ctx;
	const review = parseManifest(readFileSync(manifestPath, "utf8"), {
		origins: {
			saas: project.urls.saas,
			marketing: project.urls.marketing,
			docs: project.urls.docs,
			mailPreview: project.urls.mailPreview,
		},
		admin: login,
		member: {
			email: process.env.FUUTU_REVIEW_MEMBER_EMAIL ?? "member@fuutu.local",
			password: login.password,
		},
	});
	await ctx.ensureSession();
	closeOrcaReview(ctx);

	const pages = [];
	const signedIn = new Set();
	for (const { persona, tabs } of review.windows) {
		const profile = ensureProfile(persona);
		for (const tab of tabs) {
			let page;
			if (!signedIn.has(persona.key)) {
				// Sign in once per persona — the profile keeps the cookie.
				page = createTab(
					root,
					`${project.urls.saas}/api/auth/get-session`,
					profile,
				);
				ready(page, project.urls.saas);
				if (!authenticate(page, persona, ctx.seed)) {
					log(
						`  ${persona.label}: sign-in as ${persona.email} failed — sign in manually`,
					);
				}
				signedIn.add(persona.key);
				goto(page, tab.url);
			} else {
				page = createTab(root, tab.url, profile);
				ready(page, tab.url);
			}
			pages.push(page);
			if (tab.viewport === "mobile") {
				try {
					orca(["set", "device", "--page", page, "--name", DEVICE_MOBILE]);
				} catch (err) {
					log(`  ${tab.tag} mobile view: ${err.message}`);
				}
			}
			label(page, tab.tag);
			if (tab.click && !clickByRole(page, tab.click)) {
				log(
					`  ${tab.tag} could not click ${tab.click.role} "${tab.click.name}"`,
				);
			}
			log(`  ok ${tab.tag} · ${profileLabel(persona)}`);
		}
	}

	mkdirSync(join(root, ".fuutu/session"), { recursive: true });
	writeFileSync(
		stateFile(root),
		JSON.stringify({ target: "orca", title: review.title, pages }, null, "\t"),
	);
	writeFileSync(checklistFile(root), reviewChecklist(review));
	// The checklist is the review's front page: open it in front, in this worktree.
	try {
		orca([
			"file",
			"open",
			checklistFile(root),
			"--worktree",
			worktreeOf(root),
			"--focus",
		]);
	} catch (err) {
		log(`checklist tab: ${err.message}`);
	}
	// The Orca board shows the worktree under "In review", marked unread.
	try {
		orca([
			"worktree",
			"set",
			"--worktree",
			worktreeOf(root),
			"--workspace-status",
			"in-review",
			"--unread",
			"--comment",
			`Review: ${review.title} · ${pages.length} ${review.lang === "de" ? "Tabs" : "tabs"}`,
		]);
	} catch (err) {
		log(`board status: ${err.message}`);
	}
	process.stdout.write(`\n${checkTable(review)}\n`);
	log(
		"review open in Orca — checklist: .fuutu/session/review.md; `pnpm dev:session review --read` reads it back, `--close` closes the tabs",
	);
	return review;
}
