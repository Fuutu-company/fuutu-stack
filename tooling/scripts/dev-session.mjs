#!/usr/bin/env node
/**
 * Live dev session: apps and one visible browser stay up for the whole coding session.
 * Commands: start · ensure · status · stop · reset · review <manifest.json> | --close | --read.
 * Nothing is stopped automatically; `stop` is for the human.
 * Docs: coding-agents/dev-session
 */
import { spawn, spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	ensureSlot,
	findRoot,
	readDotEnv,
	readProject,
	slotEnv,
} from "../ports/index.mjs";
import { appBrowsers } from "./app-browsers.mjs";
import { parseSysctlTime, staleReasons } from "./dev-session-clock.mjs";
import { orcaBrowser } from "./dev-session-orca.mjs";
import {
	closeReview as closeChromiumReview,
	namedBrowser,
	notify,
	openPage,
	runReview,
	spawnBrowser,
} from "./dev-session-review.mjs";
import {
	checkAdapters,
	checkTable,
	parseManifest,
	pickBrowser,
	readChecklist,
	reviewChecklist,
} from "./dev-session-review-lib.mjs";
import { collectOpenWork } from "./open-work.mjs";
import { detachedEnv, devGroupIsOurs } from "./process-identity.mjs";

const ROOT = findRoot(dirname(fileURLToPath(import.meta.url)));
const STATE_DIR = join(ROOT, ".fuutu/session");
const PROFILE_DIR = join(ROOT, ".fuutu/browser/session");
const DEV_LOG = join(STATE_DIR, "dev.log");
const PID_FILE = join(STATE_DIR, "dev.pid");
const STAMP_FILE = join(STATE_DIR, "dev-servers.json");

const command = process.argv[2] ?? "start";
const PROJECT =
	command === "start" || command === "review"
		? await ensureSlot(ROOT)
		: readProject(ROOT);
if (!PROJECT && command !== "ensure") {
	process.stdout.write(
		"[dev-session] no port slot yet — run `pnpm dev:session` first\n",
	);
	process.exit(command === "status" ? 0 : 1);
}
if (PROJECT?.notice) process.stdout.write(`[dev-session] ${PROJECT.notice}\n`);
const CDP_PORT = PROJECT?.ports.browser;
const APPS = PROJECT
	? [
			{
				name: "Marketing",
				url: PROJECT.urls.marketing,
				port: PROJECT.ports.marketing,
			},
			{
				name: "Docs",
				url: `${PROJECT.urls.docs}/docs`,
				port: PROJECT.ports.docs,
			},
			{
				name: "SaaS",
				url: `${PROJECT.urls.saas}/dashboard`,
				port: PROJECT.ports.saas,
			},
		]
	: [];
const ENV = PROJECT
	? (() => {
			const base = { ...readDotEnv(ROOT), ...process.env };
			return { ...base, ...slotEnv(PROJECT, base) };
		})()
	: process.env;
// Seeded dev-only account (packages/db/prisma/seed.ts) — never a real secret.
const LOGIN = {
	email: process.env.FUUTU_SESSION_EMAIL ?? "admin@fuutu.local",
	password: process.env.FUUTU_SESSION_PASSWORD ?? "DevPassword!2345",
};

const log = (msg) => process.stdout.write(`[dev-session] ${msg}\n`);
const seedDev = () =>
	run("pnpm", ["db:seed"], { env: { ...ENV, NODE_ENV: "development" } });

const portOpen = (port) =>
	new Promise((resolve) => {
		const socket = connect({ port, host: "127.0.0.1" });
		socket.setTimeout(800);
		socket.once("connect", () => {
			socket.destroy();
			resolve(true);
		});
		socket.once("error", () => resolve(false));
		socket.once("timeout", () => {
			socket.destroy();
			resolve(false);
		});
	});

async function waitFor(check, label, timeoutMs = 240_000) {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		if (await check()) return;
		await new Promise((r) => setTimeout(r, 1000));
	}
	throw new Error(`timed out waiting for ${label}`);
}

const run = (cmd, args, opts = {}) =>
	spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit", env: ENV, ...opts })
		.status === 0;

async function ensureDatabase() {
	if (!(await portOpen(5432))) {
		log("starting database (pnpm db:start)");
		run("pnpm", ["db:start"]);
		await waitFor(() => portOpen(5432), "postgres on :5432", 60_000);
	}
	log(`applying migrations to "${PROJECT.database}" (prisma migrate deploy)`);
	if (
		!run("pnpm", [
			"--filter",
			"@fuutu/db",
			"exec",
			"prisma",
			"migrate",
			"deploy",
		])
	) {
		throw new Error(
			"migrate deploy failed — the local DB history does not match prisma/migrations. Fix it yourself (for a throwaway local DB: `pnpm --filter @fuutu/db exec prisma migrate reset`), then rerun.",
		);
	}
}

/** Slot > 0 uses prefixed buckets (s1-avatars …). */
async function ensureBuckets() {
	const endpoint = ENV.S3_ENDPOINT;
	const buckets = Object.keys(ENV)
		.filter((k) => /^S3_BUCKET_/.test(k) && ENV[k])
		.map((k) => ENV[k]);
	if (
		!PROJECT.storageBucketPrefix ||
		!endpoint ||
		!/localhost|127\.0\.0\.1/.test(endpoint)
	)
		return;
	try {
		const require = createRequire(join(ROOT, "packages/storage/package.json"));
		const {
			S3Client,
			HeadBucketCommand,
			CreateBucketCommand,
		} = require("@aws-sdk/client-s3");
		const s3 = new S3Client({
			endpoint,
			region: ENV.S3_REGION ?? "us-east-1",
			forcePathStyle: true,
			credentials: {
				accessKeyId: ENV.S3_ACCESS_KEY_ID ?? "",
				secretAccessKey: ENV.S3_SECRET_ACCESS_KEY ?? "",
			},
		});
		for (const Bucket of buckets) {
			await s3.send(new HeadBucketCommand({ Bucket })).catch(async () => {
				await s3.send(new CreateBucketCommand({ Bucket }));
				log(`created storage bucket ${Bucket}`);
			});
		}
	} catch (err) {
		log(
			`storage buckets not prepared (${err.message}) — uploads may fail until MinIO runs`,
		);
	}
}

function gitHead() {
	const result = spawnSync("git", ["rev-parse", "HEAD"], {
		cwd: ROOT,
		encoding: "utf8",
	});
	return result.status === 0 ? result.stdout.trim() : null;
}

function sysctlTime(key) {
	if (process.platform !== "darwin") return null;
	const result = spawnSync("sysctl", ["-n", key], { encoding: "utf8" });
	return result.status === 0 ? parseSysctlTime(result.stdout) : null;
}

function staleness() {
	let stamp = null;
	try {
		stamp = JSON.parse(readFileSync(STAMP_FILE, "utf8"));
	} catch {}
	return staleReasons(stamp, {
		head: gitHead(),
		lastSleep: sysctlTime("kern.sleeptime"),
		lastWake: sysctlTime("kern.waketime"),
	});
}

async function appsUp() {
	return (await Promise.all(APPS.map((a) => portOpen(a.port)))).every(Boolean);
}

async function waitAppsDown() {
	for (let i = 0; i < 30; i++) {
		const open = await Promise.all(APPS.map((a) => portOpen(a.port)));
		if (!open.some(Boolean)) return;
		await new Promise((r) => setTimeout(r, 1000));
	}
}

async function ensureApps() {
	if (await appsUp()) {
		// A server that ran across a sleep breaks React's dev timings (vercel/next.js#86060).
		if (!staleness().includes("slept")) {
			log("apps already running — reusing them");
			return;
		}
		log("the machine slept since the apps started — restarting them");
		if (!stopApps()) {
			log(
				"could not restart apps dev:session did not start — reusing them; restart them yourself",
			);
			return;
		}
		await waitAppsDown();
	}
	mkdirSync(STATE_DIR, { recursive: true });
	log(`starting apps (pnpm dev) — log: ${DEV_LOG}`);
	const out = openSync(DEV_LOG, "a");
	// The apps must outlive the agent that started them: detached, stdin closed, SIGHUP ignored, no agent-host tree tag.
	const child = spawn("nohup", ["pnpm", "dev"], {
		cwd: ROOT,
		detached: true,
		stdio: ["ignore", out, out],
		env: detachedEnv(process.env),
	});
	child.unref();
	writeFileSync(PID_FILE, String(child.pid));
	writeFileSync(
		STAMP_FILE,
		JSON.stringify({ startedAt: Date.now(), head: gitHead() }),
	);
	for (const app of APPS) {
		await waitFor(() => portOpen(app.port), `${app.name} on :${app.port}`);
	}
}

function sessionBrowserPath(chromium) {
	const custom = process.env.FUUTU_SESSION_BROWSER;
	return custom && existsSync(custom) ? custom : chromium.executablePath();
}

function playwright() {
	const require = createRequire(join(ROOT, "apps/saas/package.json"));
	return require("@playwright/test");
}

async function ensureBrowser() {
	const { chromium } = playwright();
	if (!(await portOpen(CDP_PORT))) {
		mkdirSync(PROFILE_DIR, { recursive: true });
		log(`opening the session browser (CDP :${CDP_PORT})`);
		const executable = namedBrowser({
			root: ROOT,
			executable: sessionBrowserPath(chromium),
			name: `Dev · ${PROJECT.name}`.replace(/[/:\\]/g, "-").slice(0, 60),
			id: `s${PROJECT.slot}.session`,
			log,
		});
		// Never takes focus (FUUTU_BROWSER_FOREGROUND=1 restores the old launch).
		spawnBrowser(executable, [
			`--window-name=${PROJECT.name} · slot ${PROJECT.slot}`,
			`--remote-debugging-port=${CDP_PORT}`,
			`--user-data-dir=${PROFILE_DIR}`,
			// Own app copy → own bundle id: no macOS keychain prompt.
			"--use-mock-keychain",
			// Hides the "Chrome for Testing" infobar.
			"--disable-infobars",
			"--no-first-run",
			"--no-default-browser-check",
			"--window-size=1440,960",
		]);
		await waitFor(() => portOpen(CDP_PORT), "session browser", 30_000);
	}

	const browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
	const context = browser.contexts()[0];
	const cdp = await browser.newBrowserCDPSession();
	const pages = context.pages();
	let hasWindow = pages.length > 0;
	for (const app of APPS) {
		const origin = new URL(app.url).origin;
		let page = pages.find((p) => p.url().startsWith(origin));
		if (!page) {
			const blank = pages.find((p) => p.url() === "about:blank");
			if (blank) pages.splice(pages.indexOf(blank), 1);
			page =
				blank ??
				(await openPage(context, cdp, {
					newWindow: !hasWindow,
					bounds: { width: 1440, height: 960 },
				}));
			hasWindow = true;
			await page.goto(app.url, { waitUntil: "domcontentloaded" });
		}
		if (app.name === "SaaS") await signIn(page, app.url);
	}
	await browser.close(); // disconnects only — the session browser stays open
}

async function signIn(page, dashboardUrl) {
	await page.goto(dashboardUrl, { waitUntil: "domcontentloaded" });
	if (!/\/auth\/sign-in/.test(page.url())) return;
	const attempt = async () => {
		await page.getByLabel("Email").fill(LOGIN.email);
		await page.getByLabel("Password").fill(LOGIN.password);
		await page.getByLabel("Password").press("Enter");
		await page
			.waitForURL((url) => !url.pathname.startsWith("/auth/sign-in"), {
				timeout: 15_000,
			})
			.catch(() => {});
		return !/\/auth\/sign-in/.test(page.url());
	};
	if (await attempt()) return log(`signed in as ${LOGIN.email}`);
	log("sign-in failed — seeding dev accounts (pnpm db:seed) and retrying");
	run("pnpm", ["db:seed"], { env: { ...ENV, NODE_ENV: "development" } });
	await page.goto(dashboardUrl, { waitUntil: "domcontentloaded" });
	if (await attempt()) return log(`signed in as ${LOGIN.email}`);
	log(`could not sign in as ${LOGIN.email} — sign in manually in the SaaS tab`);
}

async function status() {
	log(`${PROJECT.name} · slot ${PROJECT.slot} · database ${PROJECT.database}`);
	for (const app of APPS) {
		log(
			`${app.name.padEnd(9)} ${app.url}  ${(await portOpen(app.port)) ? "up" : "down"}`,
		);
	}
	log(`Browser   ${await BROWSER.describe(browserContext())}`);
}

/** Kills the process group only after proving dev.pid still is it: macOS reuses PIDs. */
function stopApps() {
	if (!existsSync(PID_FILE)) return false;
	const pid = Number(readFileSync(PID_FILE, "utf8"));
	const identity = devGroupIsOurs({ pid, root: ROOT });
	rmSync(PID_FILE, { force: true });
	rmSync(STAMP_FILE, { force: true });
	if (!identity.ok) {
		log(
			`not stopping anything: ${identity.reason} — removed the stale dev.pid`,
		);
		return false;
	}
	try {
		process.kill(-pid, "SIGTERM");
		return true;
	} catch {
		return false;
	}
}

async function stop() {
	await closeReview();
	if (stopApps()) log("stopped the apps");
	else log("apps were not started by dev:session (or already stopped)");
	await BROWSER.stopSession?.(browserContext());
}

async function closeSessionBrowser() {
	if (!(await portOpen(CDP_PORT))) return;
	const { chromium } = playwright();
	const browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
	const cdp = await browser.newBrowserCDPSession();
	await cdp.send("Browser.close").catch(() => {});
	log("closed the session browser");
}

/** Turbopack's on-disk dev cache can corrupt (endless reloads that survive a restart). */
async function reset() {
	stopApps();
	await waitAppsDown();
	for (const app of readdirSync(join(ROOT, "apps"))) {
		const cache = join(ROOT, "apps", app, ".next", "dev");
		if (existsSync(cache)) {
			rmSync(cache, { recursive: true, force: true });
			log(`cleared ${app} dev cache`);
		}
	}
	await start();
}

async function start() {
	await ensureDatabase();
	await ensureBuckets();
	await ensureApps();
	await BROWSER.ensureSession(browserContext());
	await status();
}

if (command === "ensure") {
	if (process.env.CI) process.exit(0);
	process.stdout.write(collectOpenWork(ROOT));
	if (process.env.FUUTU_DEV_SESSION === "0") process.exit(0);
	// SessionStart hook: never block the agent.
	mkdirSync(STATE_DIR, { recursive: true });
	const out = openSync(join(STATE_DIR, "ensure.log"), "a");
	spawn(process.execPath, [fileURLToPath(import.meta.url), "start"], {
		cwd: ROOT,
		detached: true,
		stdio: ["ignore", out, out],
		env: detachedEnv(process.env),
	}).unref();
	log("starting in the background — log: .fuutu/session/ensure.log");
	process.exit(0);
}

const browserContext = () => ({
	root: ROOT,
	project: PROJECT,
	apps: APPS,
	login: LOGIN,
	checklistPath: CHECKLIST_FILE,
	seed: seedDev,
	log,
});

const chromiumBrowser = {
	name: "chromium",
	describe: async () =>
		`Chromium session browser, CDP :${CDP_PORT} ${(await portOpen(CDP_PORT)) ? "up" : "down"}`,
	detect: () => true,
	ensureSession: () => ensureBrowser(),
	openReview: (review, ctx) => {
		const { chromium } = playwright();
		return runReview(review, {
			...ctx,
			chromium,
			executable: sessionBrowserPath(chromium),
		});
	},
	closeReview: (ctx) =>
		closeChromiumReview({ ...ctx, chromium: playwright().chromium }),
	stopSession: () => closeSessionBrowser(),
};

const ADAPTERS = checkAdapters([...appBrowsers, orcaBrowser, chromiumBrowser]);
// FUUTU_BROWSER=<name> | auto: app adapters that detect their IDE, then Orca, then Chromium.
const BROWSER = (() => {
	try {
		return pickBrowser(ADAPTERS);
	} catch (err) {
		log(err.message);
		process.exit(1);
	}
})();
const CHECKLIST_FILE = join(STATE_DIR, "review.md");
const REVIEW_FILE = join(STATE_DIR, "review-open.json");

async function closeReview() {
	let name = "chromium"; // reviews opened before adapters existed
	if (existsSync(REVIEW_FILE)) {
		name = JSON.parse(readFileSync(REVIEW_FILE, "utf8")).browser ?? name;
	}
	const adapter = ADAPTERS.find((a) => a.name === name) ?? BROWSER;
	const closed = await adapter.closeReview(browserContext());
	rmSync(REVIEW_FILE, { force: true });
	return closed;
}

async function ensureFreshSession() {
	const reasons = (await appsUp()) ? staleness() : [];
	if (reasons.length === 0) return start();
	if (!existsSync(PID_FILE)) {
		log(
			`apps are stale (${reasons.join(", ")}) but dev:session did not start them — restart them yourself`,
		);
		return start();
	}
	log(`apps are stale (${reasons.join(", ")}) — resetting them first`);
	return reset();
}

async function review() {
	const raw = process.argv[3];
	// pnpm runs scripts from the repo root; resolve against the caller's cwd.
	const arg =
		raw && !raw.startsWith("--")
			? resolve(process.env.INIT_CWD ?? process.cwd(), raw)
			: raw;
	if (arg === "--close") {
		if (!(await closeReview())) log("no review open");
		return;
	}
	if (arg === "--read") {
		const items = existsSync(CHECKLIST_FILE)
			? readChecklist(readFileSync(CHECKLIST_FILE, "utf8"))
			: [];
		process.stdout.write(`${JSON.stringify(items, null, "\t")}\n`);
		return;
	}
	if (!arg || !existsSync(arg)) {
		throw new Error(
			"usage: pnpm dev:session review <manifest.json> | --read | --close (manifest format: tooling/scripts/dev-session-review-lib.mjs)",
		);
	}
	const manifest = parseManifest(readFileSync(arg, "utf8"), {
		origins: {
			saas: PROJECT.urls.saas,
			marketing: PROJECT.urls.marketing,
			docs: PROJECT.urls.docs,
			mailPreview: PROJECT.urls.mailPreview,
		},
		admin: LOGIN,
		member: {
			email: process.env.FUUTU_REVIEW_MEMBER_EMAIL ?? "member@fuutu.local",
			password: LOGIN.password,
		},
	});
	// Close the old review first, so reopened session tabs land next to the chat, never in the review pane.
	await closeReview();
	await ensureFreshSession();
	mkdirSync(STATE_DIR, { recursive: true });
	writeFileSync(CHECKLIST_FILE, reviewChecklist(manifest));
	writeFileSync(
		REVIEW_FILE,
		JSON.stringify({ browser: BROWSER.name, title: manifest.title }),
	);
	await BROWSER.openReview(manifest, browserContext());
	process.stdout.write(`\n${checkTable(manifest)}\n`);
	log(
		`review open (${BROWSER.name}) — checklist .fuutu/session/review.md; \`pnpm dev:session review --read\` reads it back, \`--close\` closes it`,
	);
	const tabs = manifest.windows.reduce((n, w) => n + w.tabs.length, 0);
	notify(
		manifest.lang === "de" ? "Review bereit" : "Review ready",
		`${manifest.title} · ${tabs} ${manifest.lang === "de" ? "Tabs" : "tabs"}`,
	);
}

const commands = { start, status, stop, reset, review };
if (!commands[command]) {
	log(
		`unknown command "${command}" — use start | ensure | status | stop | reset | review`,
	);
	process.exit(1);
}
commands[command]().catch((err) => {
	log(err.message);
	process.exit(1);
});
