/**
 * Redaction, pseudonymization and anonymization applied to every audit event before any
 * sink sees it. Browser-safe: Web Crypto only.
 */
import type { AuditEventDefinition } from "./audit-catalog";
import type { AuditConfig, AuditIdentityMode } from "./audit-config";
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

let hmacKey: Promise<CryptoKey> | null = null;
let hmacSecret: string | null = null;
let devFallbackWarned = false;

const DEV_HASH_SECRET = "fuutu-audit-dev-secret-not-for-production";
const MIN_SECRET_LENGTH = 32;
const SECRET_HINT = "generate one with: openssl rand -base64 32";

type HashEnv = Partial<Record<"NODE_ENV" | "AUDIT_HASH_SECRET", string>>;

/**
 * Whether this process can create pseudonyms the way `config` needs them —
 * a message for the boot check (`registerAuditSinks`), or `null`. Only
 * production needs a dedicated `AUDIT_HASH_SECRET` (32+ chars), and only
 * when something is hashed: failed sign-in identifiers or a
 * `pseudonymize` identity mode.
 */
export function auditHashSecretProblem(
	config: {
		capture: Pick<AuditConfig["capture"], "failedSignInIdentifier">;
		privacy: Pick<AuditConfig["privacy"], "identity">;
	},
	env: HashEnv = process.env,
): string | null {
	if (env.NODE_ENV !== "production") return null;
	const needed =
		config.capture.failedSignInIdentifier === "hash" ||
		config.privacy.identity.system === "pseudonymize" ||
		config.privacy.identity.org === "pseudonymize";
	if (!needed) return null;
	const secret = env.AUDIT_HASH_SECRET?.trim() ?? "";
	if (!secret) {
		return `AUDIT_HASH_SECRET is not set — audit pseudonyms need a dedicated secret in production (${SECRET_HINT}).`;
	}
	if (secret.length < MIN_SECRET_LENGTH) {
		return `AUDIT_HASH_SECRET needs ${MIN_SECRET_LENGTH}+ characters (${SECRET_HINT}).`;
	}
	return null;
}

/**
 * Secret for pseudonyms: `AUDIT_HASH_SECRET` (read directly — @fuutu/logs
 * never imports @fuutu/env, see config.ts). Production never falls back:
 * a missing secret throws. Development uses a fixed dev secret and warns.
 */
function auditHashSecret(): string {
	const secret = process.env.AUDIT_HASH_SECRET?.trim();
	if (secret) return secret;
	if (process.env.NODE_ENV === "production") {
		throw new Error(
			`AUDIT_HASH_SECRET is not set — audit pseudonyms need a dedicated secret in production (${SECRET_HINT}).`,
		);
	}
	if (!devFallbackWarned) {
		devFallbackWarned = true;
		try {
			console.warn(
				"[audit] AUDIT_HASH_SECRET is not set — using the development fallback for audit pseudonyms. Set it before going to production.",
			);
		} catch {
			// ignore
		}
	}
	return DEV_HASH_SECRET;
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

const pseudonym = async (value: string) =>
	`anon_${await hashAuditIdentifier(value)}`;

/** Actors whose id leads to a person (a user, or a key/token a user owns). */
const PERSONAL_ACTOR_TYPES: ReadonlySet<string> = new Set([
	"user",
	"api_key",
	"mcp_token",
]);

/** Targets whose id leads to a person. */
const PERSONAL_TARGET_TYPES: ReadonlySet<string> = new Set([
	"user",
	"member",
	"invitation",
	"session",
]);

/** Metadata keys that hold a person's id, email or an identifier hash. */
const PERSONAL_METADATA_KEY =
	/^(impersonatedBy|userId|actorId|memberId|email|identifierHash|.*(UserId|InvitationId|Email))$/;

/**
 * Applies a `privacy.identity` mode to a stored event:
 * - `keep`: unchanged.
 * - `pseudonymize`: every user-identifying value — actor, impersonator,
 *   user/member/invitation targets, personal metadata ids, IP and user
 *   agent — becomes `anon_<HMAC>` (same value → same pseudonym, so rows
 *   still correlate; reversible only for whoever holds
 *   `AUDIT_HASH_SECRET` and the original value). `userId` is cleared
 *   (it references the user table).
 * - `anonymize`: the same fields are removed for good — no correlation.
 */
export async function applyIdentityMode<T extends AuditEvent>(
	event: T,
	mode: AuditIdentityMode,
): Promise<T> {
	if (mode === "keep") return event;
	const replace = async (value: string | null | undefined) =>
		value && mode === "pseudonymize" ? pseudonym(value) : null;
	const out = { ...event };
	const personalActor =
		!out.actorType || PERSONAL_ACTOR_TYPES.has(out.actorType);
	if (personalActor) out.actorId = await replace(out.actorId ?? out.userId);
	out.userId = null;
	out.impersonatorId = await replace(out.impersonatorId);
	if (out.targetType && PERSONAL_TARGET_TYPES.has(out.targetType)) {
		out.targetId = await replace(out.targetId);
	}
	out.ip = await replace(out.ip);
	out.userAgent = await replace(out.userAgent);
	if (out.metadata) {
		const metadata: Record<string, unknown> = {};
		for (const [key, value] of Object.entries(out.metadata)) {
			if (!PERSONAL_METADATA_KEY.test(key)) {
				metadata[key] = value;
			} else if (mode === "pseudonymize" && typeof value === "string") {
				// An identifier hash is already keyed — keep it as it is.
				metadata[key] =
					key === "identifierHash" ? value : await pseudonym(value);
			}
		}
		out.metadata = Object.keys(metadata).length > 0 ? metadata : undefined;
	}
	return out;
}
