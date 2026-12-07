#!/usr/bin/env node
/**
 * Playwright MCP attached to this project's session browser on its port-slot CDP port, so agents of
 * several worktrees never drive each other's browser. Without a Chromium session it runs headless.
 */
import { spawn } from "node:child_process";
import { join } from "node:path";
import { ensureSlot, findRoot, readProject } from "../ports/index.mjs";
import { appBrowsers } from "./app-browsers.mjs";
import { isOrca } from "./dev-session-review-lib.mjs";

const root = findRoot();
const project = readProject(root) ?? (await ensureSlot(root, { touch: false }));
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
