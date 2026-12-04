/**
 * Redaction and anonymization applied to every audit event before any
 * sink sees it. Browser-safe: Web Crypto only.
 */
import type { AuditEventDefinition } from "./audit-catalog";
import type { AuditAnonymizeConfig, AuditConfig } from "./audit-config";
import type { AuditEvent } from "./types";

/** Keys that never reach a sink, whatever the event allows. */
export const SENSITIVE_METADATA_KEY =
	/password|secret|token|api[-_]?key|credential|session|cookie|private/i;

/** Keys the kit sets itself that look sensitive but carry ids only. */
const SAFE_KEYS = new Set(["impersonatedBy"]);

const MAX_DEPTH = 3;

function capValue(value: unknown, maxString: number, depth: number): unknown {
	if (typeof value === "string") {
		return value.length > maxString ? `${value.slice(0, maxString)}…` : value;
	}
	if (value === null || typeof value !== "object") return value;
	if (depth >= MAX_DEPTH) return "[nested]";
	if (Array.isArray(value)) {
		return value.slice(0, 50).map((v) => capValue(v, maxString, depth + 1));
	}
	return Object.fromEntries(
		Object.entries(value as Record<string, unknown>)
			.filter(
				([key]) => !SENSITIVE_METADATA_KEY.test(key) || SAFE_KEYS.has(key),
			)
			.map(([key, v]) => [key, capValue(v, maxString, depth + 1)]),
	);
}

/**
 * Metadata as stored: only the event's allowed keys (when it declares
 * them), never secret-looking keys, strings capped, nesting cut, and the
 * whole object replaced by `{ truncated: true }` above the byte limit.
 * Returns the dropped keys so callers can warn in development.
 */
export function redactMetadata(
	metadata: Record<string, unknown> | undefined,
	definition: Pick<AuditEventDefinition, "metadata">,
	limits: AuditConfig["limits"],
): { metadata: Record<string, unknown> | undefined; dropped: string[] } {
	if (!metadata) return { metadata: undefined, dropped: [] };
	const allowed = definition.metadata ? new Set(definition.metadata) : null;
	const dropped: string[] = [];
	const kept: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(metadata)) {
		if (value === undefined) continue;
		if (allowed && !allowed.has(key)) {
			dropped.push(key);
			continue;
		}
		if (SENSITIVE_METADATA_KEY.test(key) && !SAFE_KEYS.has(key)) {
			dropped.push(key);
			continue;
		}
		kept[key] = capValue(value, limits.maxStringLength, 1);
	}
	if (Object.keys(kept).length === 0) return { metadata: undefined, dropped };
	const bytes = new TextEncoder().encode(JSON.stringify(kept)).length;
	return {
		metadata: bytes > limits.maxMetadataBytes ? { truncated: true } : kept,
		dropped,
	};
}

/** IPv4 → /24, IPv6 → /48; anything else unchanged. */
export function truncateIp(ip: string): string {
	if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
		return `${ip.split(".").slice(0, 3).join(".")}.0`;
	}
	if (ip.includes(":")) {
		const groups = ip.split("::")[0]?.split(":") ?? [];
		return `${groups.slice(0, 3).join(":")}::`;
	}
	return ip;
}

let hmacKey: Promise<CryptoKey> | null = null;
let hmacSecret: string | null = null;

/**
 * Secret for pseudonyms: `AUDIT_HASH_SECRET`, else `BETTER_AUTH_SECRET`
 * (read directly — @fuutu/logs never imports @fuutu/env, see config.ts).
 */
function auditHashSecret(): string {
	return (
		process.env.AUDIT_HASH_SECRET ||
		process.env.BETTER_AUTH_SECRET ||
		"fuutu-audit-dev-secret"
	);
}

/**
 * Keyed hash (HMAC-SHA-256, hex, 32 chars) — the same input always gives
 * the same pseudonym, which cannot be reversed without the secret.
 */
export async function hashAuditIdentifier(value: string): Promise<string> {
	const secret = auditHashSecret();
	if (!hmacKey || hmacSecret !== secret) {
		hmacSecret = secret;
		hmacKey = crypto.subtle.importKey(
			"raw",
			new TextEncoder().encode(secret),
			{ name: "HMAC", hash: "SHA-256" },
			false,
			["sign"],
		);
	}
	const signature = await crypto.subtle.sign(
		"HMAC",
		await hmacKey,
		new TextEncoder().encode(value),
	);
	return Array.from(new Uint8Array(signature).slice(0, 16), (b) =>
		b.toString(16).padStart(2, "0"),
	).join("");
}

/**
 * Applies `privacy.anonymize.<scope>` to a stored event: the actor's user
 * id becomes a pseudonym (`actorId`, `userId` cleared), the IP is
 * truncated or dropped, the user agent dropped.
 */
export async function anonymizeEvent(
	event: AuditEvent,
	settings: AuditAnonymizeConfig,
): Promise<AuditEvent> {
	const out = { ...event };
	if (settings.actor && out.userId) {
		out.actorId = `anon_${await hashAuditIdentifier(out.userId)}`;
		out.userId = null;
	}
	if (settings.actor && out.impersonatorId) {
		out.impersonatorId = `anon_${await hashAuditIdentifier(out.impersonatorId)}`;
	}
	if (out.ip) {
		if (settings.ip === "none") out.ip = null;
		else if (settings.ip === "truncated") out.ip = truncateIp(out.ip);
	}
	if (!settings.userAgent) out.userAgent = null;
	return out;
}
