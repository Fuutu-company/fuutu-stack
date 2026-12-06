#!/usr/bin/env node
/**
 * Runs an integration suite (`test:integration`) on its own database:
 * `<db>-it-<suite>` of this project's port slot — never the dev session's
 * `<db>` (the rows the tests write would fill the app's admin lists).
 *
 *   node ../../tooling/scripts/with-integration-db.mjs db cross-env RUN_DB_TESTS=1 dotenv -c -e ../../.env -- vitest run …
 *
 * Fresh per run, like CI: drop, `prisma migrate deploy` (no seed — the tests
 * create their own rows), run the command, and drop it again when the suite
 * passed (a failed run keeps it for debugging; the next run drops it).
 * Only a local database is ever touched; with a remote DATABASE_URL the
 * suite refuses to run. In CI the command runs unchanged on its ephemeral
 * database.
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
