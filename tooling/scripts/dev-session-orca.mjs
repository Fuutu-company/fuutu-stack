/**
 * Orca adapter for `pnpm dev:session`: session and review open as tabs of Orca's
 * built-in browser, one isolated profile per persona, the checklist as a file tab.
 * Not using Orca? Delete this file and its import in dev-session.mjs.
 * Docs: coding-agents/review-handover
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
	isOrca,
	profileLabel,
	windowNameFor,
} from "./dev-session-review-lib.mjs";

const DEVICE_MOBILE = "iPhone 15";

const CLI_TIMEOUT_MS = 60_000;

const spawnOrca = (args) =>
	spawnSync(process.env.ORCA_CLI_COMMAND || "orca", args, {
		encoding: "utf8",
		maxBuffer: 16 * 1024 * 1024,
		timeout: CLI_TIMEOUT_MS,
	});
let runOrca = spawnOrca;

/** Tests swap the CLI for a stub: `(args) => ({ stdout, stderr?, error? })`. */
export function useOrcaRunner(runner) {
	runOrca = runner ?? spawnOrca;
	splitSupported = true;
}

export function orca(args) {
	const res = runOrca([...args, "--json"]);
	if (res.error) {
		throw new Error(
			res.error.code === "ETIMEDOUT"
				? `orca ${args[0]} ${args[1] ?? ""}: no answer within ${CLI_TIMEOUT_MS / 1000} s — is Orca running?`
				: `orca CLI not available (${res.error.message})`,
		);
	}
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

/** A dev server's first compile can be slow; an early load lands on Chromium's error page and is reloaded. */
function ready(page, url, timeoutMs = 180_000) {
	const origin = new URL(url).origin;
	const end = Date.now() + timeoutMs;
	while (Date.now() < end) {
		settle(page);
		let here = null;
		try {
			here = evaluate(page, "location.origin");
		} catch (err) {
			if (/was not found/.test(err.message)) throw err;
		}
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

const activated = new Set();

/** Orca loads a worktree's browser tabs only once its window has shown that worktree; until then every page command fails. */
function ensureLoaded(root, page) {
	const loaded = () =>
		orca(["tab", "list", "--worktree", worktreeOf(root)]).tabs.find(
			(t) => t.browserPageId === page,
		)?.loaded !== false;
	if (loaded()) return;
	if (!activated.has(root)) {
		orca(["worktree", "activate", "--worktree", worktreeOf(root)]);
		activated.add(root);
	}
	for (let i = 0; i < 40 && !loaded(); i++) pause(250);
}

let splitSupported = true;

function createTab(root, url, profile, { split } = {}) {
	const args = [
		"tab",
		"create",
		"--url",
		url,
		"--worktree",
		worktreeOf(root),
		"--profile",
		profile,
	];
	let page;
	if (split && splitSupported) {
		try {
			page = orca([...args, "--split", split]).browserPageId;
		} catch (err) {
			if (!/split/i.test(err.message)) throw err;
			splitSupported = false;
		}
	}
	page ??= orca(args).browserPageId;
	ensureLoaded(root, page);
	return page;
}

/** Returns "unchanged", "changed" or false. The page must be on the SaaS origin. */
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
	if (email === persona.email) return "unchanged";
	if (email) call("/api/auth/sign-out", {});
	if (!persona.email) return "changed";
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
	return res?.ok ? "changed" : false;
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

const sessionFile = (root) => join(root, ".fuutu/session/orca-session.json");
const stateFile = (root) => join(root, ".fuutu/session/review-orca.json");

const originOf = (url) => {
	try {
		return new URL(url).origin;
	} catch {
		return null;
	}
};

/**
 * One session tab per app: the remembered one wins, then the first; other matches are closed.
 * Tabs of another profile and review tabs never count.
 * @param {{ apps: { name: string, url: string }[], tabs: { browserPageId: string, url?: string, title?: string, profileId?: string }[], known?: Record<string, string>, reviewPages?: string[], profile?: string }} input
 * @returns {{ keep: Record<string, string | null>, close: string[] }}
 */
export function planSessionTabs({
	apps,
	tabs,
	known = {},
	reviewPages = [],
	profile,
}) {
	const review = new Set(reviewPages);
	const candidates = tabs.filter(
		(t) =>
			!review.has(t.browserPageId) &&
			!(t.title ?? "").startsWith("[") &&
			(!profile || !t.profileId || t.profileId === profile),
	);
	const keep = {};
	const close = [];
	for (const app of apps) {
		const origin = originOf(app.url);
		const mine = candidates.filter((t) => originOf(t.url ?? "") === origin);
		const kept =
			mine.find((t) => t.browserPageId === known[app.name]) ?? mine[0];
		keep[app.name] = kept?.browserPageId ?? null;
		for (const t of mine) if (t !== kept) close.push(t.browserPageId);
	}
	return { keep, close };
}

/** Idempotent: existing session tabs are reused (never reloaded), duplicates closed, missing ones opened. */
export function ensureOrcaSession({ root, apps, login, seed, log }) {
	const admin = { key: "admin", label: "Admin", ...login };
	const profile = ensureProfile(admin);
	const read = (file, key, fallback) =>
		existsSync(file)
			? (JSON.parse(readFileSync(file, "utf8"))[key] ?? fallback)
			: fallback;
	const { keep, close } = planSessionTabs({
		apps,
		tabs: orca(["tab", "list", "--worktree", worktreeOf(root)]).tabs,
		known: read(sessionFile(root), "pages", {}),
		reviewPages: read(stateFile(root), "pages", []),
		profile,
	});
	for (const page of close) {
		try {
			orca(["tab", "close", "--page", page]);
		} catch {}
	}
	if (close.length) log(`closed ${close.length} duplicate session tab(s)`);
	const pages = {};
	for (const app of apps) {
		const reuse = keep[app.name];
		const page = reuse ?? createTab(root, app.url, profile);
		pages[app.name] = page;
		mkdirSync(join(root, ".fuutu/session"), { recursive: true });
		writeFileSync(sessionFile(root), JSON.stringify({ pages }, null, "\t"));
		if (!reuse && !ready(page, app.url)) {
			log(`${app.name}: ${app.url} did not load in the Orca tab`);
			continue;
		}
		if (app.name !== "SaaS") continue;
		// A reused tab is never reloaded — only a signed-out one is signed in again.
		let signedIn;
		try {
			signedIn = authenticate(page, admin, seed);
		} catch {
			signedIn = false;
		}
		if (signedIn === "changed") goto(page, app.url);
		if (signedIn === "changed" || (signedIn && !reuse))
			log(`signed in as ${login.email} (Orca tab)`);
		else if (!signedIn)
			log(`could not sign in as ${login.email} — sign in in the SaaS tab`);
	}
	log("session tabs open in Orca's browser (this worktree)");
}

export const REVIEW_SPLIT = "right";

/**
 * The checklist opens first, while the chat's group is the only one, so it lands next to the chat;
 * then every item goes into the same right pane.
 * @param {import("./dev-session-review-lib.d.mts").Review} review
 */
export function planOrcaReview(review) {
	const signedIn = new Set();
	const tabs = [];
	for (const { persona, tabs: items } of review.windows) {
		for (const tab of items) {
			tabs.push({
				persona,
				tab,
				signIn: !signedIn.has(persona.key),
				split: REVIEW_SPLIT,
			});
			signedIn.add(persona.key);
		}
	}
	return { checklist: "left", tabs };
}

export function closeOrcaReview({ root, log }) {
	const file = stateFile(root);
	if (!existsSync(file)) return false;
	const state = JSON.parse(readFileSync(file, "utf8"));
	for (const page of state.pages ?? []) {
		try {
			orca(["tab", "close", "--page", page]);
		} catch {}
	}
	// Leave the board as the reviewer left it, unless it still says "In review".
	try {
		const { worktree } = orca([
			"worktree",
			"show",
			"--worktree",
			worktreeOf(root),
		]);
		const reset =
			worktree?.workspaceStatus === "in-review"
				? ["--workspace-status", "in-progress", "--read"]
				: [];
		orca([
			"worktree",
			"set",
			"--worktree",
			worktreeOf(root),
			"--comment",
			"",
			...reset,
		]);
	} catch {}
	rmSync(file, { force: true });
	log(
		`closed review "${state.title}" (${(state.pages ?? []).length} Orca tab(s))`,
	);
	return true;
}

/**
 * @param {import("./dev-session-review-lib.d.mts").Review} review
 * @param {import("./dev-session-review-lib.d.mts").BrowserContext} ctx
 */
export function openOrcaReview(review, ctx) {
	const { root, project, log } = ctx;
	const plan = planOrcaReview(review);
	const pages = [];
	const profiles = new Map();
	const save = () => {
		mkdirSync(join(root, ".fuutu/session"), { recursive: true });
		writeFileSync(
			stateFile(root),
			JSON.stringify({ title: review.title, pages }, null, "\t"),
		);
	};
	// Open the checklist before the browser pane exists, so it joins the chat's group.
	try {
		orca([
			"file",
			"open",
			ctx.checklistPath,
			"--worktree",
			worktreeOf(root),
			"--focus",
		]);
	} catch (err) {
		log(`checklist tab: ${err.message}`);
	}
	for (const { persona, tab, signIn, split } of plan.tabs) {
		if (!profiles.has(persona.key))
			profiles.set(persona.key, ensureProfile(persona));
		const profile = profiles.get(persona.key);
		let page;
		if (signIn) {
			page = createTab(
				root,
				`${project.urls.saas}/api/auth/get-session`,
				profile,
				{ split },
			);
			ready(page, project.urls.saas);
			if (authenticate(page, persona, ctx.seed) === false) {
				log(
					`  ${persona.label}: sign-in as ${persona.email} failed — sign in manually`,
				);
			}
			goto(page, tab.url);
		} else {
			page = createTab(root, tab.url, profile, { split });
			ready(page, tab.url);
		}
		pages.push(page);
		save(); // `--close` finds every tab even if a later one fails
		if (tab.viewport === "mobile") {
			try {
				orca(["set", "device", "--page", page, "--name", DEVICE_MOBILE]);
			} catch (err) {
				log(`  ${tab.tag} mobile view: ${err.message}`);
			}
		}
		label(page, tab.tag);
		if (tab.click && !clickByRole(page, tab.click)) {
			log(`  ${tab.tag} could not click ${tab.click.role} "${tab.click.name}"`);
		}
		log(`  ok ${tab.tag} · ${profileLabel(persona)}`);
	}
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
}

/** @type {import("./dev-session-review-lib.d.mts").BrowserAdapter} */
export const orcaBrowser = {
	name: "orca",
	describe: () => "Orca built-in browser (tabs of this worktree)",
	detect: isOrca,
	ensureSession: ensureOrcaSession,
	openReview: openOrcaReview,
	closeReview: closeOrcaReview,
};
