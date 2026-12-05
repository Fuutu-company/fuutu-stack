/**
 * Logs configuration — owned by @fuutu/logs.
 *
 * Reads `process.env` directly (like `@fuutu/utils/getBaseUrl`) because
 * @fuutu/logs is a foundational package imported by every other package,
 * including those with minimal test setups. Importing `@fuutu/env/saas`
 * here would force every consumer to have DATABASE_URL / BETTER_AUTH_SECRET
 * set — unacceptable for a logger. The env vars are still declared in
 * `@fuutu/env/saas` for type-safe access in app code.
 */

/** Drain identifiers — evlog adapter names. Console is always on (evlog default). */
export type DrainId = "console" | "sentry" | "axiom" | "fs" | "memory";
/** Audit sinks with a real implementation: console (built-in) and db
 * (`prismaAuditSink`, registered at boot by `registerAuditSinks()` from
 * `@fuutu/db`). Several run at once — `LOG_AUDIT_SINK=db,console`. */
export type AuditSinkId = "console" | "db";

/** Audit sinks when `LOG_AUDIT_SINK` is unset: stored and printed. */
export const DEFAULT_AUDIT_SINKS: readonly AuditSinkId[] = ["db", "console"];

const VALID_DRAINS = ["console", "sentry", "axiom", "fs", "memory"] as const;
const VALID_SINKS = ["console", "db"] as const;
/** `LOG_AUDIT_SINK=none` — no audit sink at all. */
const NO_SINKS = "none";
const VALID_LEVELS = ["debug", "info", "warn", "error"] as const;

/** Strip line breaks so untrusted env values can't inject newlines into warnings. */
const stripLineBreaks = (value: string): string =>
	value.replace(/[\n\r\u2028\u2029]/g, "");

/**
 * Parse LOG_DRAIN env var into a list of drain ids.
 * Format: comma-separated, e.g. "sentry,fs" or "console" or "".
 * "console" is always on (evlog's default output) and is filtered out
 * of the returned list — only *additional* drains are returned.
 */
function parseDrains(raw: string | undefined): DrainId[] {
	if (!raw?.trim()) return [];
	const names = raw
		.split(",")
		.map((s) => s.trim().toLowerCase())
		.filter(Boolean);
	const valid: DrainId[] = [];
	for (const name of names) {
		if ((VALID_DRAINS as readonly string[]).includes(name)) {
			if (name !== "console") {
				valid.push(name as DrainId);
			}
		} else {
			console.warn(
				`[logs] Unknown drain "${stripLineBreaks(name)}" — ignoring.`,
			);
		}
	}
	return valid;
}

/**
 * Parse LOG_AUDIT_SINK into a list of audit sinks.
 * Format: comma-separated, e.g. "db,console", "db", "console" or "none".
 * Unset or empty → `DEFAULT_AUDIT_SINKS`. Unknown names are ignored with a
 * warning; a value with no valid name falls back to the default (an
 * audit trail is never switched off by a typo — only by "none").
 */
function parseAuditSinks(raw: string | undefined): AuditSinkId[] {
	if (!raw?.trim()) return [...DEFAULT_AUDIT_SINKS];
	const names = raw
		.split(",")
		.map((s) => s.trim().toLowerCase())
		.filter(Boolean);
	if (names.length === 1 && names[0] === NO_SINKS) return [];
	const valid: AuditSinkId[] = [];
	for (const name of names) {
		if ((VALID_SINKS as readonly string[]).includes(name)) {
			if (!valid.includes(name as AuditSinkId)) valid.push(name as AuditSinkId);
		} else {
			console.warn(
				`[logs] Unknown LOG_AUDIT_SINK entry "${stripLineBreaks(name)}" — ignoring.`,
			);
		}
	}
	return valid.length > 0 ? valid : [...DEFAULT_AUDIT_SINKS];
}

function readEnv(
	key: string,
	fallback: string,
	allowed: readonly string[],
): string {
	const value = process.env[key] || fallback;
	if (!allowed.includes(value)) {
		console.warn(
			`[logs] Invalid ${key} "${stripLineBreaks(value)}" — falling back to "${fallback}".`,
		);
		return fallback;
	}
	return value;
}

export const logsConfig = {
	/** Additional drains beyond evlog's built-in console output. */
	get drains(): DrainId[] {
		return parseDrains(process.env.LOG_DRAIN);
	},
	/** Active audit sinks (`LOG_AUDIT_SINK`, default `db,console`; `none` = off). */
	get auditSinks(): AuditSinkId[] {
		return parseAuditSinks(process.env.LOG_AUDIT_SINK);
	},
	/** @deprecated Use `auditSinks` — `"db"` when the db sink is active, else `"console"`. */
	get auditSink(): AuditSinkId {
		return parseAuditSinks(process.env.LOG_AUDIT_SINK).includes("db")
			? "db"
			: "console";
	},
	get level(): "debug" | "info" | "warn" | "error" {
		return readEnv("LOG_LEVEL", "info", VALID_LEVELS) as
			| "debug"
			| "info"
			| "warn"
			| "error";
	},
} as const;
