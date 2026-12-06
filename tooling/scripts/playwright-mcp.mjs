#!/usr/bin/env node
/**
 * Playwright MCP for this project — connects to the project's visible session
 * browser (`pnpm dev:session`) on its port-slot CDP port, so agents of several
 * projects or worktrees never drive each other's browser. `.mcp.json` runs
 * this instead of `@playwright/mcp` directly (it cannot read the slot).
 * Without a Chromium session (Orca, app browser adapters) it runs headless.
 */
import { spawn } from "node:child_process";
import { join } from "node:path";
import { ensureSlot, findRoot, readProject } from "../ports/index.mjs";
import { appBrowsers } from "./app-browsers.mjs";
import { isOrca } from "./dev-session-review-lib.mjs";

const root = findRoot();
const project = readProject(root) ?? (await ensureSlot(root, { touch: false }));
// Only the Chromium session has a CDP browser to attach to. With another
// session browser (Orca, an app adapter) agents use that browser's own tools;
// this MCP then runs its own invisible browser.
const wanted = (process.env.FUUTU_BROWSER ?? "auto").trim().toLowerCase();
const chromiumSession =
	wanted === "chromium" ||
	(wanted === "auto" &&
		!isOrca(process.env) &&
		!appBrowsers.some((a) => a.detect(process.env)));
const browserArgs = chromiumSession
	? [`--cdp-endpoint=http://127.0.0.1:${project.ports.browser}`]
	: ["--headless", "--isolated"];
const child = spawn(
	"pnpm",
	[
		"dlx",
		"@playwright/mcp@0.0.84",
		...browserArgs,
		`--output-dir=${join(root, ".playwright-mcp-artifacts")}`,
		...process.argv.slice(2),
	],
	{ cwd: root, stdio: "inherit" },
);
child.on("exit", (code) => process.exit(code ?? 0));
