/**
 * `pnpm dev:session review <manifest.json>` — the review handover at the end
 * of an agent task: one browser per persona (admin, member, guest, any seeded
 * email), one tab per reviewable item titled `[id label] …`, and a check
 * table. `pnpm dev:session review --close` closes them again.
 *
 * Why separate browser processes instead of contexts in the session browser:
 * a review must outlive the command (no node process may linger), and a
 * context created over CDP either dies with the connection or — with
 * `disposeOnDetach: false` — survives but cannot run extensions, so tab
 * labels would vanish on the first click. A persistent profile per persona
 * (`.fuutu/browser/review-<persona>`) keeps its login between reviews, runs
 * the label extension (`dev-session-review-extension/`) and shows up as its
 * own app. On macOS each persona browser is an APFS clone of the browser app
 * (copy-on-write: ~0 bytes, ~0.2 s) with its own name and a badged icon, so
 * the Dock and ⌘-Tab show "Review · <title> · Member" before anyone clicks.
 * Anything that fails there falls back to the plain browser binary;
 * `FUUTU_BROWSER_APP=0` turns the clone off.
 */
import { spawn, spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import {
	browserName,
	checkTable,
	launchCommand,
	parseManifest,
	targetParams,
	wantsForeground,
	windowNameFor,
} from "./dev-session-review-lib.mjs";
import {
	browserIsOurs,
	bundlePlistEdits,
	detachedEnv,
} from "./process-identity.mjs";

const EXTENSION_DIR = join(import.meta.dirname, "dev-session-review-extension");
const PERSONA_COLORS = {
	admin: "#2563eb",
	member: "#16a34a",
	guest: "#6b7280",
};
const MOBILE_BOUNDS = { width: 500, height: 900 }; // Chrome's minimum width
const DESKTOP_BOUNDS = { width: 1440, height: 960 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

/* ------------------------------------------------------------------ */
/* Named browser apps (macOS)                                          */
/* ------------------------------------------------------------------ */

const appsDir = (root) => join(root, ".fuutu/browser/apps");
const LSREGISTER =
	"/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";

/**
 * Executable of a copy of the browser app named `name` (Dock, ⌘-Tab) —
 * macOS only; returns `executable` unchanged everywhere else or on failure.
 * @param {{ root: string, executable: string, name: string, id: string, icon?: string|null, log: (m: string) => void }} o
 */
export function namedBrowser({ root, executable, name, id, icon = null, log }) {
	const match = /^(.*?\.app)\/Contents\/MacOS\/[^/]+$/.exec(executable);
	if (
		process.platform !== "darwin" ||
		process.env.FUUTU_BROWSER_APP === "0" ||
		!match
	) {
		return executable;
	}
	const source = match[1];
	const dir = appsDir(root);
	const app = join(dir, `${name}.app`);
	try {
		mkdirSync(dir, { recursive: true });
		// Keep Spotlight / Launchpad from listing the clones.
		writeFileSync(join(dir, ".metadata_never_index"), "");
		const stamp = `v2\n${source}\n${statSync(join(source, "Contents/Info.plist")).mtimeMs}\n${icon ?? ""}`;
		const stampFile = join(app, "Contents/.fuutu-source");
		const fresh =
			existsSync(stampFile) && readFileSync(stampFile, "utf8") === stamp;
		if (!fresh) {
			rmSync(app, { recursive: true, force: true });
			// -c: APFS clone (copy-on-write) — no extra disk space, a fraction of a second.
			if (spawnSync("cp", ["-cR", source, app]).status !== 0)
				throw new Error("cp -c failed (not APFS?)");
			const withIcon = Boolean(icon && existsSync(icon));
			const infoPlist = join(app, "Contents/Info.plist");
			for (const edit of bundlePlistEdits({ name, id, icon: withIcon })) {
				const r = spawnSync("plutil", [...edit, infoPlist]);
				// -remove of a key the browser does not have is fine.
				if (r.status !== 0 && edit[0] !== "-remove")
					throw new Error("could not rename the app");
			}
			if (withIcon) {
				const iconFile =
					spawnSync(
						"plutil",
						[
							"-extract",
							"CFBundleIconFile",
							"raw",
							join(app, "Contents/Info.plist"),
						],
						{ encoding: "utf8" },
					).stdout.trim() || "app.icns";
				const target = join(
					app,
					"Contents/Resources",
					iconFile.endsWith(".icns") ? iconFile : `${iconFile}.icns`,
				);
				rmSync(target, { force: true }); // break the clone link, then write ours
				writeFileSync(target, readFileSync(icon));
			}
			// Info.plist is sealed by the signature — re-sign the outer app ad hoc.
			if (spawnSync("codesign", ["--force", "--sign", "-", app]).status !== 0)
				throw new Error("codesign failed");
			// Register the new name and icon so the Dock / ⌘-Tab pick them up.
			spawnSync(LSREGISTER, ["-f", app]);
			spawnSync("touch", [app]);
			writeFileSync(stampFile, stamp);
		}
		return join(app, "Contents/MacOS", basename(executable));
	} catch (err) {
		log(
			`browser app "${name}" not created (${err.message}) — using the plain browser`,
		);
		rmSync(app, { recursive: true, force: true });
		return executable;
	}
}

/**
 * Badged icons (persona letter on the browser's own icon), rendered with
 * the headless browser in one go. Best effort — returns {} on failure.
 */
async function badgeIcons({ root, executable, chromium, badges, log }) {
	const match = /^(.*?\.app)\/Contents\/MacOS\/[^/]+$/.exec(executable);
	if (
		process.platform !== "darwin" ||
		process.env.FUUTU_BROWSER_APP === "0" ||
		!match
	)
		return {};
	const dir = join(appsDir(root), "icons");
	const out = {};
	try {
		mkdirSync(dir, { recursive: true });
		const base = join(dir, "base.png");
		const iconFile =
			spawnSync(
				"plutil",
				[
					"-extract",
					"CFBundleIconFile",
					"raw",
					join(match[1], "Contents/Info.plist"),
				],
				{ encoding: "utf8" },
			).stdout.trim() || "app.icns";
		const src = join(
			match[1],
			"Contents/Resources",
			iconFile.endsWith(".icns") ? iconFile : `${iconFile}.icns`,
		);
		if (
			spawnSync("sips", ["-s", "format", "png", src, "--out", base]).status !==
			0
		)
			throw new Error("sips failed");
		const todo = badges.filter((b) => !existsSync(join(dir, `${b.key}.icns`)));
		if (todo.length) {
			const browser = await chromium.launch({
				executablePath: executable,
				headless: true,
			});
			const page = await browser.newPage({
				viewport: { width: 512, height: 512 },
			});
			const img = `data:image/png;base64,${readFileSync(base).toString("base64")}`;
			for (const b of todo) {
				await page.setContent(
					`<body style="margin:0;background:transparent"><div style="position:relative;width:512px;height:512px">
<img src="${img}" style="width:512px;height:512px">
<div style="position:absolute;right:8px;bottom:8px;min-width:200px;height:200px;padding:0 24px;box-sizing:border-box;border-radius:100px;background:${b.color};border:14px solid #fff;color:#fff;font:700 120px/172px -apple-system,Helvetica,sans-serif;text-align:center">${b.text}</div>
</div></body>`,
				);
				const png = join(dir, `${b.key}.png`);
				await page.screenshot({ path: png, omitBackground: true });
				spawnSync("sips", [
					"-s",
					"format",
					"icns",
					png,
					"--out",
					join(dir, `${b.key}.icns`),
				]);
			}
			await browser.close();
		}
		for (const b of badges) {
			const icns = join(dir, `${b.key}.icns`);
			if (existsSync(icns)) out[b.key] = icns;
		}
	} catch (err) {
		log(`review icons skipped (${err.message.split("\n")[0]})`);
	}
	return out;
}

/* ------------------------------------------------------------------ */
/* Never take focus                                                    */
/* ------------------------------------------------------------------ */

/**
 * Starts a headful browser detached — on macOS in the background with no
 * window (launchCommand), so the developer's frontmost app keeps focus.
 * @returns {boolean} true when the browser starts without a window
 */
export function spawnBrowser(executable, args) {
	const cmd = launchCommand({
		executable,
		args,
		platform: process.platform,
		foreground: wantsForeground(),
	});
	// No agent-host tree tag: the browser must outlive the agent (`open`
	// hands this environment to the app).
	spawn(cmd.command, cmd.args, {
		detached: true,
		stdio: "ignore",
		env: detachedEnv(process.env),
	}).unref();
	return cmd.background;
}

/**
 * A new tab (or window) created over CDP in the background, unselected —
 * Playwright's newPage selects the tab; never bring a page to the front.
 */
export async function openPage(
	context,
	cdp,
	{ newWindow = false, bounds } = {},
) {
	const pageEvent = context.waitForEvent("page");
	const { targetId } = await cdp.send(
		"Target.createTarget",
		targetParams({
			url: "about:blank",
			newWindow,
			foreground: wantsForeground(),
		}),
	);
	const page = await pageEvent;
	if (newWindow && bounds) {
		const { windowId } = await cdp.send("Browser.getWindowForTarget", {
			targetId,
		});
		await cdp.send("Browser.setWindowBounds", { windowId, bounds });
	}
	return page;
}

/** macOS notification — shows a banner, never changes focus. */
export function notify(title, message) {
	if (process.platform !== "darwin") return;
	const q = (s) => JSON.stringify(String(s));
	spawnSync("osascript", [
		"-e",
		`display notification ${q(message)} with title ${q(title)}`,
	]);
}

/* ------------------------------------------------------------------ */
/* Review browsers                                                     */
/* ------------------------------------------------------------------ */

const stateFile = (root) => join(root, ".fuutu/session/review-state.json");

async function launch({ root, executable, name, key }) {
	const profile = join(root, `.fuutu/browser/review-${key}`);
	mkdirSync(profile, { recursive: true });
	const portFile = join(profile, "DevToolsActivePort");
	rmSync(portFile, { force: true });
	const args = [
		`--window-name=${name}`,
		`--user-data-dir=${profile}`,
		"--remote-debugging-port=0",
		`--load-extension=${EXTENSION_DIR}`,
		// The clone has its own bundle id: keep cookies out of the login keychain
		// so macOS never prompts for "Safe Storage" access.
		"--use-mock-keychain",
		"--password-store=basic",
		"--disable-infobars",
		"--hide-crash-restore-bubble",
		"--no-first-run",
		"--no-default-browser-check",
		"--window-size=1440,960",
	];
	if (process.platform === "linux") args.push(`--class=${name}`);
	spawnBrowser(executable, args);
	for (let i = 0; i < 300; i++) {
		if (existsSync(portFile)) {
			const port = Number(readFileSync(portFile, "utf8").split("\n")[0]);
			// pid: read over CDP (SystemInfo) once connected — `open` is not it.
			if (port) return { name, key, pid: null, port, profile };
		}
		await sleep(100);
	}
	throw new Error(`review browser "${name}" did not start`);
}

/** Signs the persona in through Better Auth (locale-independent), or out for a guest. */
async function authenticate(page, saasUrl, persona, seed) {
	await page.goto(`${saasUrl}/api/auth/get-session`, {
		waitUntil: "domcontentloaded",
	});
	const call = (path, body) =>
		page.evaluate(
			async ([p, b]) => {
				const res = await fetch(p, {
					method: b ? "POST" : "GET",
					credentials: "include",
					headers: b ? { "content-type": "application/json" } : {},
					body: b ? JSON.stringify(b) : undefined,
				});
				const text = await res.text();
				return {
					ok: res.ok,
					status: res.status,
					json: text ? JSON.parse(text) : null,
				};
			},
			[path, body ?? null],
		);
	const current = await call("/api/auth/get-session");
	const email = current.json?.user?.email ?? null;
	if (email === persona.email) return true;
	if (email) await call("/api/auth/sign-out", {});
	if (!persona.email) return true;
	const signIn = () =>
		call("/api/auth/sign-in/email", {
			email: persona.email,
			password: persona.password,
		});
	let res = await signIn();
	if (!res.ok && res.status === 401) {
		seed();
		res = await signIn();
	}
	return res.ok;
}

async function openTab(page, tab, log) {
	await page
		.goto(tab.url, { waitUntil: "domcontentloaded", timeout: 90_000 })
		.catch((err) => log(`  ${tab.tag} ${err.message.split("\n")[0]}`));
	// Mark the tab (the extension keeps the prefix on later navigations) and
	// label the current document right away.
	await page
		.evaluate(
			([name, tag]) => {
				window.name = name;
				const apply = () => {
					if (document.title.startsWith(tag)) return;
					const rest = document.title.replace(/^\[[^\]]*\]\s*/, "");
					document.title = rest ? `${tag} ${rest}` : tag;
				};
				apply();
				setInterval(apply, 500);
			},
			[windowNameFor(tab.tag), tab.tag],
		)
		.catch(() => {});
	if (tab.click) {
		await page
			.getByRole(tab.click.role, { name: tab.click.name })
			.first()
			.click({ timeout: 20_000 })
			.catch(() =>
				log(
					`  ${tab.tag} could not click ${tab.click.role} "${tab.click.name}"`,
				),
			);
	}
}

/**
 * Persona browser: sign in (or out), then open its windows' tabs —
 * desktop tabs in the main window, each mobile tab in its own narrow window.
 */
async function fillBrowser({ chromium, entry, windows, saasUrl, seed, log }) {
	const browser = await chromium.connectOverCDP(
		`http://127.0.0.1:${entry.port}`,
	);
	try {
		const context = browser.contexts()[0];
		const cdp = await browser.newBrowserCDPSession();
		const info = await cdp.send("SystemInfo.getProcessInfo").catch(() => null);
		entry.pid =
			info?.processInfo?.find((p) => p.type === "browser")?.id ?? null;
		// Started without a window (macOS background launch): create the main
		// window over CDP, in the background.
		const first =
			context.pages()[0] ??
			(await openPage(context, cdp, {
				newWindow: true,
				bounds: DESKTOP_BOUNDS,
			}));
		const ok = await authenticate(first, saasUrl, windows[0].persona, seed);
		if (!ok)
			log(
				`  ${entry.name}: sign-in as ${windows[0].persona.email} failed — sign in manually`,
			);
		let reuse = first;
		const newWindowPage = (bounds) =>
			openPage(context, cdp, { newWindow: true, bounds });
		for (const [w, { tabs }] of windows.entries()) {
			const desktop = tabs.filter((t) => t.viewport === "desktop");
			for (const [i, tab] of desktop.entries()) {
				const page =
					reuse ??
					(w > 0 && i === 0
						? await newWindowPage(DESKTOP_BOUNDS)
						: await openPage(context, cdp));
				reuse = null;
				await openTab(page, tab, log);
				log(`  ok ${entry.name} ${tab.tag}`);
			}
		}
		for (const { tabs } of windows) {
			for (const tab of tabs.filter((t) => t.viewport === "mobile")) {
				const page = reuse ?? (await newWindowPage(MOBILE_BOUNDS));
				reuse = null;
				await openTab(page, tab, log);
				log(`  ok ${entry.name} ${tab.tag} (mobile)`);
			}
		}
	} finally {
		await browser.close(); // disconnects only — the review browser stays open
	}
}

/** Closes the review browsers of the last `review` run and removes their apps. */
export async function closeReview({ root, chromium, log }) {
	const file = stateFile(root);
	if (!existsSync(file)) return false;
	const state = JSON.parse(readFileSync(file, "utf8"));
	for (const entry of state.browsers ?? []) {
		// The stored port and pid may belong to someone else by now (random
		// CDP port, macOS reuses PIDs): only touch a browser running with
		// this review's profile.
		let closed = false;
		try {
			const browser = await chromium.connectOverCDP(
				`http://127.0.0.1:${entry.port}`,
				{ timeout: 3000 },
			);
			const cdp = await browser.newBrowserCDPSession();
			const info = await cdp
				.send("SystemInfo.getProcessInfo")
				.catch(() => null);
			const pid = info?.processInfo?.find((p) => p.type === "browser")?.id;
			if (browserIsOurs({ pid, profile: entry.profile }).ok) {
				await cdp.send("Browser.close").catch(() => {});
				closed = true;
			} else await browser.close();
		} catch {}
		const identity = browserIsOurs({ pid: entry.pid, profile: entry.profile });
		if (!closed && identity.ok) {
			process.kill(entry.pid, "SIGTERM");
			closed = true;
		} else if (!closed && entry.pid) {
			log(`  ${entry.name}: ${identity.reason} — nothing to close`);
		}
		for (let i = 0; i < 50 && closed && entry.pid && alive(entry.pid); i++)
			await sleep(100);
	}
	// Remove the apps the closed review created (the session browser's stays).
	const dir = appsDir(root);
	if (existsSync(dir)) {
		for (const name of readdirSync(dir)) {
			if (name.startsWith("Review · ") && name.endsWith(".app")) {
				rmSync(join(dir, name), { recursive: true, force: true });
			}
		}
	}
	rmSync(file, { force: true });
	log(
		`closed review "${state.title}" (${(state.browsers ?? []).length} browser(s))`,
	);
	return true;
}

/**
 * @param {string} manifestPath
 * @param {{ root: string, project: any, login: {email:string,password:string}, chromium: any, executable: string, ensureSession: () => Promise<void>, seed: () => void, log: (m: string) => void }} ctx
 */
export async function runReview(manifestPath, ctx) {
	const { root, project, login, chromium, executable, log } = ctx;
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
	await closeReview(ctx);

	// One browser per persona; a persona listed twice gets a second window.
	const groups = new Map();
	for (const w of review.windows) {
		if (!groups.has(w.persona.key)) groups.set(w.persona.key, []);
		groups.get(w.persona.key).push(w);
	}
	const icons = await badgeIcons({
		root,
		executable,
		chromium,
		log,
		badges: [...groups.values()].map(([w]) => ({
			key: `${w.persona.key}-s${project.slot}`,
			text: w.persona.label.slice(0, 1).toUpperCase(),
			color: PERSONA_COLORS[w.persona.key] ?? "#9333ea",
		})),
	});
	const entries = await Promise.all(
		[...groups.entries()].map(([key, windows]) => {
			const name = browserName(review.title, windows[0].persona);
			const exe = namedBrowser({
				root,
				executable,
				name,
				id: `s${project.slot}.review.${key}`,
				icon: icons[`${key}-s${project.slot}`] ?? null,
				log,
			});
			return launch({ root, executable: exe, name, key });
		}),
	);
	mkdirSync(join(root, ".fuutu/session"), { recursive: true });
	writeFileSync(
		stateFile(root),
		JSON.stringify({ title: review.title, browsers: entries }, null, "\t"),
	);
	for (const entry of entries) {
		await fillBrowser({
			chromium,
			entry,
			windows: groups.get(entry.key),
			saasUrl: project.urls.saas,
			seed: ctx.seed,
			log,
		});
	}
	// Now with the browser pids (read over CDP) for `--close`.
	writeFileSync(
		stateFile(root),
		JSON.stringify({ title: review.title, browsers: entries }, null, "\t"),
	);
	const table = checkTable(review);
	writeFileSync(
		join(root, ".fuutu/session/review.md"),
		`# ${review.title}\n\n${table}`,
	);
	process.stdout.write(`\n${table}\n`);
	log(
		"review open — the table is also in .fuutu/session/review.md; `pnpm dev:session review --close` closes it",
	);
	// Everything opened in the background — tell the human it is ready.
	const tabs = review.windows.reduce((n, w) => n + w.tabs.length, 0);
	notify(
		review.lang === "de" ? "Review bereit" : "Review ready",
		`${review.title} · ${tabs} ${review.lang === "de" ? "Tabs" : "tabs"} · ${entries.map((e) => e.name).join(", ")}`,
	);
	return review;
}
