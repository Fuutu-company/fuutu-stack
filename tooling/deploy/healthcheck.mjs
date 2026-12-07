#!/usr/bin/env node
/**
 * Container healthcheck without curl (Railpack images ship only node): exit 0 below status 500.
 *   node /app/tooling/deploy/healthcheck.mjs [path]   # saas: /api/version
 */
const TIMEOUT_MS = 5_000;

const path = process.argv[2] ?? "/";
const port = process.env.PORT || "3000";
const url = `http://127.0.0.1:${port}${path.startsWith("/") ? path : `/${path}`}`;

try {
	const res = await fetch(url, {
		redirect: "manual",
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	if (res.status < 500) process.exit(0);
	process.stderr.write(`[healthcheck] ${url} → ${res.status}\n`);
} catch (err) {
	process.stderr.write(`[healthcheck] ${url} → ${err.message}\n`);
}
process.exit(1);
