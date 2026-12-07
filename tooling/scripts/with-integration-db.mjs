#!/usr/bin/env node
/**
 * Runs an integration suite on its own fresh database `<db>-it-<suite>`, never the dev one.
 * Dropped again when the suite passes (kept for debugging on failure). Local databases only.
 */
import { spawnSync } from "node:child_process";
import {
	ensureSlot,
	findRoot,
	isIntegrationResetTarget,
	isLocal,
	readDotEnv,
	readProject,
	slotEnv,
} from "../ports/index.mjs";

const [suite, cmd, ...rest] = process.argv.slice(2);
if (!suite || !cmd) {
	process.stderr.write(
		"usage: with-integration-db.mjs <suite> <command> [args…]\n",
	);
	process.exit(1);
}

const run = (command, args, env, input) =>
	spawnSync(command, args, {
		stdio: input ? ["pipe", "inherit", "inherit"] : "inherit",
		input,
		env,
	}).status ?? 1;

if (process.env.CI) process.exit(run(cmd, rest, process.env));

const root = findRoot();
const project = readProject(root) ?? (await ensureSlot(root));
const base = { ...readDotEnv(root), ...process.env };
if (!base.DATABASE_URL) {
	process.stderr.write(
		"[integration] no DATABASE_URL: copy .env.example to .env (or set DATABASE_URL)\n",
	);
	process.exit(1);
}
if (!isLocal(base.DATABASE_URL)) {
	process.stderr.write(
		"[integration] DATABASE_URL is not local — integration tests write real rows and only run on a local database.\n",
	);
	process.exit(1);
}
const env = {
	...process.env,
	...slotEnv(project, base, { integration: suite }),
};
const url = env.DATABASE_URL;
// Only ever this slot's local `<database>-it-<suite>`.
if (!isIntegrationResetTarget(url, project, suite)) {
	process.stderr.write(`[integration] refusing to reset ${url}\n`);
	process.exit(1);
}
const maintenance = new URL(url);
const name = decodeURIComponent(maintenance.pathname.slice(1));
if (Buffer.byteLength(name) > 63) {
	process.stderr.write(
		`[integration] database name "${name}" exceeds Postgres' 63-byte limit — shorten DATABASE_URL's database name.\n`,
	);
	process.exit(1);
}
maintenance.pathname = "/postgres";

const prisma = (args, { extra = {}, input } = {}) =>
	run(
		"pnpm",
		["--dir", root, "--filter", "@fuutu/db", "exec", "prisma", ...args],
		{ ...env, ...extra },
		input,
	);
const drop = () =>
	prisma(["db", "execute", "--stdin"], {
		extra: { DATABASE_URL: maintenance.toString() },
		input: `DROP DATABASE IF EXISTS "${name.replaceAll('"', '""')}" WITH (FORCE);`,
	});

process.stdout.write(`[integration] ${suite} suite on database ${name}\n`);
const dropped = drop();
if (dropped !== 0) process.exit(dropped);
const migrated = prisma(["migrate", "deploy"]);
if (migrated !== 0) process.exit(migrated);
const status = run(cmd, rest, env);
if (status === 0) drop();
process.exit(status);
