/**
 * Logs configuration. Reads `process.env` directly: importing `@fuutu/env/saas`
 * would make every package need DATABASE_URL and BETTER_AUTH_SECRET.
 */

/** evlog adapter names; console is always on. */
export type DrainId = "console" | "sentry" | "axiom" | "fs" | "memory";
/** Several can run at once: `LOG_AUDIT_SINK=db,console`. */
export type AuditSinkId = "console" | "db";

/** When `LOG_AUDIT_SINK` is unset. */
export const DEFAULT_AUDIT_SINKS: readonly AuditSinkId[] = ["db", "console"];

const VALID_DRAINS = ["console", "sentry", "axiom", "fs", "memory"] as const;
const VALID_SINKS = ["console", "db"] as const;
const NO_SINKS = "none";
const VALID_LEVELS = ["debug", "info", "warn", "error"] as const;

/** Strip line breaks so untrusted env values can't inject newlines into warnings. */
const stripLineBreaks = (value: string): string =>
	value.replace(/[\n\r\u2028\u2029]/g, "");

/** Additional drains from comma-separated `LOG_DRAIN`; "console" is always on and filtered out. */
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

/** Comma-separated `LOG_AUDIT_SINK`. A typo never switches auditing off; only "none" does. */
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
	get drains(): DrainId[] {
		return parseDrains(process.env.LOG_DRAIN);
	},
	get auditSinks(): AuditSinkId[] {
		return parseAuditSinks(process.env.LOG_AUDIT_SINK);
	},
	/** @deprecated Use `auditSinks`. */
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
