/**
 * Review handover — pure helpers for `pnpm dev:session review` (no I/O).
 *
 * The manifest an agent writes at the end of a task:
 *
 *   {
 *     "title": "Audit log",            // names the review browsers
 *     "lang": "de",                     // check table language (en | de)
 *     "windows": [{
 *       "persona": "admin",             // admin | member | guest | { email, password?, label? }
 *       "tabs": [{
 *         "id": "1.2", "label": "Admin audit log",
 *         "url": "/admin/audit-logs",   // path on `app` (default saas) or a full slot URL
 *         "app": "saas",                // saas | marketing | docs | mailPreview
 *         "viewport": "mobile",         // optional: desktop (default) | mobile
 *         "click": { "role": "tab", "name": "Billing" },  // optional, once after load
 *         "check": "Filter by actor narrows the list."
 *       }]
 *     }]
 *   }
 */

export const APPS = ["saas", "marketing", "docs", "mailPreview"];
export const WINDOW_NAME_PREFIX = "fuutu-review:";

const TEXT = {
	en: {
		guest: "Guest",
		signedOut: "signed out",
		head: ["Window", "Tab", "URL", "Login", "Check"],
		password: "Password",
	},
	de: {
		guest: "Gast",
		signedOut: "abgemeldet",
		head: ["Fenster", "Tab", "URL", "Login", "Prüfen"],
		password: "Passwort",
	},
};

const TOP_KEYS = ["title", "lang", "windows"];
const WINDOW_KEYS = ["persona", "tabs"];
const PERSONA_KEYS = ["email", "password", "label"];
const TAB_KEYS = ["id", "label", "url", "app", "viewport", "click", "check"];

export class ManifestError extends Error {
	constructor(issues) {
		super(`invalid review manifest:\n  - ${issues.join("\n  - ")}`);
		this.issues = issues;
	}
}

const isObject = (v) =>
	typeof v === "object" && v !== null && !Array.isArray(v);
const nonEmpty = (v, max = 200) =>
	typeof v === "string" && v.trim().length > 0 && v.length <= max;

function unknownKeys(value, allowed, path, issues) {
	for (const key of Object.keys(value)) {
		if (!allowed.includes(key)) {
			issues.push(
				`${path}: unknown key "${key}" (allowed: ${allowed.join(", ")})`,
			);
		}
	}
}

const slug = (s) =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "");

function parsePersona(raw, path, lang, opts, issues) {
	if (raw === "admin") return { key: "admin", label: "Admin", ...opts.admin };
	if (raw === "member")
		return { key: "member", label: "Member", ...opts.member };
	if (raw === "guest") {
		return {
			key: "guest",
			label: TEXT[lang].guest,
			email: null,
			password: null,
		};
	}
	if (isObject(raw)) {
		unknownKeys(raw, PERSONA_KEYS, path, issues);
		const ok =
			typeof raw.email === "string" && /^[^\s@]+@[^\s@]+$/.test(raw.email);
		if (!ok) {
			issues.push(`${path}.email: a valid email address`);
			return null;
		}
		if (raw.password !== undefined && !nonEmpty(raw.password)) {
			issues.push(`${path}.password: a non-empty string`);
		}
		if (raw.label !== undefined && !nonEmpty(raw.label, 30)) {
			issues.push(`${path}.label: 1–30 characters`);
		}
		return {
			key: slug(raw.email),
			label: raw.label ?? raw.email.split("@")[0],
			email: raw.email,
			password: raw.password ?? opts.admin.password,
		};
	}
	issues.push(
		`${path}: "admin", "member", "guest" or { email, password?, label? }`,
	);
	return null;
}

function resolveUrl(raw, app, origins) {
	if (typeof raw !== "string" || raw.length === 0) return null;
	if (raw.startsWith("/") && !raw.startsWith("//")) {
		return new URL(raw, origins[app]).href;
	}
	let url;
	try {
		url = new URL(raw);
	} catch {
		return null;
	}
	const allowed = Object.values(origins).map((o) => new URL(o).origin);
	return allowed.includes(url.origin) ? url.href : null;
}

function parseTab(raw, path, origins, seen, issues) {
	if (!isObject(raw)) {
		issues.push(`${path}: an object { id, label, url, check }`);
		return null;
	}
	unknownKeys(raw, TAB_KEYS, path, issues);
	const before = issues.length;
	if (
		!(typeof raw.id === "string" && /^[A-Za-z0-9][\w.+-]{0,11}$/.test(raw.id))
	) {
		issues.push(
			`${path}.id: 1–12 characters, letters/digits/._+- (e.g. "3.2")`,
		);
	} else if (seen.has(raw.id)) {
		issues.push(`${path}.id: duplicate tab id "${raw.id}"`);
	} else seen.add(raw.id);
	if (!nonEmpty(raw.label, 60) || /[[\]\n\r]/.test(raw.label)) {
		issues.push(`${path}.label: 1–60 characters, no [ ] or line breaks`);
	}
	if (!nonEmpty(raw.check, 300) || /[\n\r]/.test(raw.check)) {
		issues.push(
			`${path}.check: what the reviewer checks, 1–300 characters, one line`,
		);
	}
	const app = raw.app ?? "saas";
	if (!APPS.includes(app))
		issues.push(`${path}.app: one of ${APPS.join(", ")}`);
	const url = APPS.includes(app) ? resolveUrl(raw.url, app, origins) : null;
	if (APPS.includes(app) && !url) {
		issues.push(
			`${path}.url: a path starting with "/" or a URL on this slot (${Object.values(origins).join(", ")})`,
		);
	}
	const viewport = raw.viewport ?? "desktop";
	if (!["desktop", "mobile"].includes(viewport)) {
		issues.push(`${path}.viewport: "desktop" or "mobile"`);
	}
	const click = raw.click ?? null;
	if (
		click !== null &&
		!(isObject(click) && nonEmpty(click.role, 40) && nonEmpty(click.name))
	) {
		issues.push(
			`${path}.click: { role, name } (an ARIA role and accessible name)`,
		);
	}
	if (issues.length > before) return null;
	const tag = `[${raw.id} ${raw.label.trim()}]`;
	return {
		id: raw.id,
		label: raw.label.trim(),
		tag,
		url,
		viewport,
		click: click && { role: click.role, name: click.name },
		check: raw.check.trim(),
	};
}

/**
 * Validates a manifest (object or JSON text) against this slot.
 * @param {unknown} input
 * @param {{ origins: Record<string,string>, admin: {email:string,password:string}, member: {email:string,password:string} }} opts
 */
export function parseManifest(input, opts) {
	const issues = [];
	let raw = input;
	if (typeof input === "string") {
		try {
			raw = JSON.parse(input);
		} catch (err) {
			throw new ManifestError([`manifest is not valid JSON (${err.message})`]);
		}
	}
	if (!isObject(raw)) throw new ManifestError(["manifest: a JSON object"]);
	unknownKeys(raw, TOP_KEYS, "manifest", issues);
	if (!nonEmpty(raw.title, 40)) issues.push("title: 1–40 characters");
	const lang = raw.lang ?? "en";
	if (!(lang in TEXT)) issues.push('lang: "en" or "de"');
	const safeLang = lang in TEXT ? lang : "en";
	const windows = [];
	if (!Array.isArray(raw.windows) || raw.windows.length === 0) {
		issues.push("windows: at least one { persona, tabs }");
	} else {
		const seen = new Set();
		raw.windows.forEach((w, i) => {
			const path = `windows[${i}]`;
			if (!isObject(w)) {
				issues.push(`${path}: an object { persona, tabs }`);
				return;
			}
			unknownKeys(w, WINDOW_KEYS, path, issues);
			const persona = parsePersona(
				w.persona ?? "admin",
				`${path}.persona`,
				safeLang,
				opts,
				issues,
			);
			if (!Array.isArray(w.tabs) || w.tabs.length === 0) {
				issues.push(`${path}.tabs: at least one tab`);
				return;
			}
			const tabs = w.tabs.map((t, j) =>
				parseTab(t, `${path}.tabs[${j}]`, opts.origins, seen, issues),
			);
			windows.push({ persona, tabs });
		});
	}
	if (issues.length) throw new ManifestError(issues);
	return { title: raw.title.trim(), lang: safeLang, windows };
}

/** `[3.2 Label] Page title` — replaces an older `[…]` prefix, never doubles. */
export function prefixTitle(title, tag) {
	const rest = (title ?? "").replace(/^\[[^\]]*\]\s*/, "");
	return rest ? `${tag} ${rest}` : tag;
}

/** Name of a persona's review browser — window name, macOS app and folder. */
export function browserName(title, persona) {
	const base = `Review · ${title}${persona.key === "admin" ? "" : ` · ${persona.label}`}`;
	return [...base]
		.map((c) => (/[/:\\]/.test(c) || c.charCodeAt(0) < 32 ? "-" : c))
		.join("")
		.slice(0, 60)
		.trim();
}

/** The tab's `window.name` survives same-site navigation; the extension reads it. */
export const windowNameFor = (tag) => `${WINDOW_NAME_PREFIX}${tag}`;
export const tagFromWindowName = (name) =>
	typeof name === "string" && name.startsWith(WINDOW_NAME_PREFIX)
		? name.slice(WINDOW_NAME_PREFIX.length)
		: null;

const cell = (s) => String(s).replace(/\|/g, "\\|").replace(/\n/g, " ");

/** Markdown check table: one row per tab. */
export function checkTable(review) {
	const t = TEXT[review.lang];
	const rows = [
		`| ${t.head.join(" | ")} |`,
		`|${t.head.map(() => "---").join("|")}|`,
	];
	const passwords = new Set();
	for (const { persona, tabs } of review.windows) {
		if (persona.password) passwords.add(persona.password);
		for (const tab of tabs) {
			rows.push(
				`| ${[
					browserName(review.title, persona),
					tab.tag,
					tab.url,
					persona.email ?? t.signedOut,
					tab.check,
				]
					.map(cell)
					.join(" | ")} |`,
			);
		}
	}
	const footer = passwords.size
		? `\n${t.password}: ${[...passwords].join(", ")}\n`
		: "\n";
	return `${rows.join("\n")}\n${footer}`;
}

/** `FUUTU_BROWSER_FOREGROUND=1` brings back windows that take focus. */
export const wantsForeground = (env = process.env) =>
	env.FUUTU_BROWSER_FOREGROUND === "1";

/**
 * How to start a headful browser without taking focus. macOS: Chrome
 * activates itself when it opens its first window, even under `open -g` —
 * so it starts through LaunchServices in the background (`open -g -n -a`)
 * with no startup window, and every window is created later over CDP with
 * `background: true` (see targetParams). Elsewhere, or with
 * FUUTU_BROWSER_FOREGROUND=1: the direct launch with a first window.
 */
export function launchCommand({ executable, args, platform, foreground }) {
	const app = /^(.*?\.app)\/Contents\/MacOS\/[^/]+$/.exec(executable)?.[1];
	if (platform === "darwin" && !foreground && app) {
		return {
			command: "open",
			args: ["-g", "-n", "-a", app, "--args", ...args, "--no-startup-window"],
			background: true,
		};
	}
	return {
		command: executable,
		args: [...args, "about:blank"],
		background: false,
	};
}

/** `Target.createTarget` params — background unless foreground is asked for. */
export function targetParams({ url, newWindow = false, foreground = false }) {
	return { url, newWindow, background: !foreground };
}

/* ------------------------------------------------------------------ */
/* Browser adapters                                                    */
/* ------------------------------------------------------------------ */

/** True when the command runs inside Orca (its terminals and chats set these). */
export const isOrca = (env = process.env) =>
	Boolean(env.ORCA_CLI_BIN_DIR || env.ORCA_APP_VERSION);

const ADAPTER_NAME = /^[a-z][a-z0-9-]{0,30}$/;

/** Throws when an adapter does not follow the BrowserAdapter contract. */
export function checkAdapters(adapters) {
	const issues = [];
	const seen = new Set();
	adapters.forEach((a, i) => {
		const at = `browser adapter ${a?.name ?? i}`;
		if (!a || typeof a !== "object") {
			issues.push(`${at}: an object`);
			return;
		}
		if (typeof a.name !== "string" || !ADAPTER_NAME.test(a.name)) {
			issues.push(`${at}: name — lowercase letters, digits and -`);
		} else if (seen.has(a.name)) {
			issues.push(`${at}: duplicate name`);
		} else seen.add(a.name);
		for (const fn of [
			"describe",
			"detect",
			"ensureSession",
			"openReview",
			"closeReview",
		]) {
			if (typeof a[fn] !== "function") issues.push(`${at}: ${fn}() missing`);
		}
	});
	if (issues.length) throw new Error(issues.join("\n"));
	return adapters;
}

/**
 * The browser the session and its reviews use. `FUUTU_BROWSER=<name>` picks
 * one adapter; `auto` (default) takes the first whose `detect(env)` is true —
 * app adapters first, then Orca (inside Orca), then Chromium (always).
 */
export function pickBrowser(adapters, env = process.env) {
	const wanted = (env.FUUTU_BROWSER ?? "auto").trim().toLowerCase();
	if (wanted !== "auto") {
		const found = adapters.find((a) => a.name === wanted);
		if (found) return found;
		throw new Error(
			`FUUTU_BROWSER="${env.FUUTU_BROWSER}" — use auto or one of: ${adapters.map((a) => a.name).join(", ")}`,
		);
	}
	const found = adapters.find((a) => a.detect(env));
	if (!found) throw new Error("no browser adapter matched this environment");
	return found;
}

const PROFILE_NAMES = { admin: "Admin", member: "Member", guest: "Guest" };

/** Browser profile (own cookie jar) of a persona — shared by all slots, same name in every language. */
export const profileLabel = (persona) =>
	`Review · ${PROFILE_NAMES[persona.key] ?? persona.label}`;

const CHECKLIST_TEXT = {
	en: {
		head: "Review",
		intro:
			"Tick an item when it works; write what is wrong on its note line. The agent reads this file back.",
		note: "Note:",
		check: "Check:",
		signedOut: "signed out",
	},
	de: {
		head: "Review",
		intro:
			"Haken setzen, wenn es passt; was nicht passt, in die Notiz-Zeile schreiben. Der Agent liest diese Datei zurück.",
		note: "Notiz:",
		check: "Prüfen:",
		signedOut: "abgemeldet",
	},
};

/** Markdown checklist the reviewer ticks — one item per review tab. */
export function reviewChecklist(review) {
	const t = CHECKLIST_TEXT[review.lang];
	const lines = [`# ${t.head}: ${review.title}`, "", t.intro, ""];
	for (const { persona, tabs } of review.windows) {
		const who = persona.email
			? persona.label
			: `${persona.label} (${t.signedOut})`;
		for (const tab of tabs) {
			lines.push(
				`- [ ] **${tab.tag}** · ${who}`,
				`  ${tab.url}`,
				`  ${t.check} ${tab.check}`,
				`  ${t.note} `,
				"",
			);
		}
	}
	return `${lines.join("\n")}\n`;
}

/** Reads a ticked checklist back: `{ id, done, note }` per item. */
export function readChecklist(markdown) {
	const items = [];
	let current = null;
	for (const line of markdown.split("\n")) {
		const item = /^- \[([ xX])\] \*\*\[([^\s\]]+)[^\]]*\]\*\*/.exec(line);
		if (item) {
			current = { id: item[2], done: item[1] !== " ", note: "" };
			items.push(current);
			continue;
		}
		const note = /^ {2}(?:Notiz|Note):\s*(.*)$/.exec(line);
		if (note && current) current.note = note[1].trim();
	}
	return items;
}
