#!/usr/bin/env node
/**
 * Deploy start: `prisma migrate deploy`, then the server. A failed migration exits before the server
 * starts; the advisory lock makes parallel replicas safe. MIGRATE_ON_START=0 skips it (read here
 * directly: this runs before env validation).
 * Docs: deployment/migrations
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

function fail(message, code = 1) {
	process.stderr.write(`[start] ${message}\n`);
	process.exit(code);
}

const [migrateArg, serverArg] = process.argv.slice(2);
if (!migrateArg || !serverArg) {
	fail("usage: start-with-migrate.mjs <migrate-dir> <server.js>");
}
const migrateDir = resolve(migrateArg);
const server = resolve(serverArg);

const FLAG = { 1: true, true: true, 0: false, false: false };
const raw = process.env.MIGRATE_ON_START ?? "";
if (raw !== "" && !Object.hasOwn(FLAG, raw)) {
	fail(`MIGRATE_ON_START must be 1/true or 0/false, got "${raw}"`);
}

if (raw !== "" && !FLAG[raw]) {
	process.stdout.write(
		`[start] MIGRATE_ON_START=${raw} — skipping migrations\n`,
	);
} else {
	const cli = join(migrateDir, "node_modules/prisma/build/index.js");
	if (!existsSync(cli)) fail(`no Prisma CLI at ${cli}`);
	process.stdout.write("[start] prisma migrate deploy\n");
	const result = spawnSync(process.execPath, [cli, "migrate", "deploy"], {
		cwd: migrateDir,
		stdio: "inherit",
		env: {
			...process.env,
			CHECKPOINT_DISABLE: "1",
			PRISMA_HIDE_UPDATE_MESSAGE: "1",
		},
	});
	if (result.error) fail(`migration did not run: ${result.error.message}`);
	if (result.status !== 0) {
		fail("migration failed — not starting the server", result.status ?? 1);
	}
}

if (!existsSync(server)) fail(`no server at ${server}`);
// In-process: the server owns this PID, so the platform's SIGTERM reaches it.
createRequire(import.meta.url)(server);
