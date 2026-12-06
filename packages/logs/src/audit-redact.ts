/**
 * Redaction, pseudonymization and anonymization applied to every audit event before any
 * sink sees it. Browser-safe: Web Crypto only.
 */
import {
	AUDIT_RESERVED_DETAIL_KEYS,
	type AuditDetailType,
	type AuditEventDefinition,
	auditDetailField,
	auditTargetOf,
} from "./audit-catalog";
import type { AuditConfig, AuditIdentityMode } from "./audit-config";
import type { AuditEvent } from "./types";

/** Keys that never reach a sink, whatever the event allows (substring match). */
export const SENSITIVE_METADATA_KEY =
	/password|passwd|secret|token|api[-_]?key|access[-_]?key|signing[-_]?key|private[-_]?key|credential|session|cookie|private|authorization|bearer|signature|jwt/i;

/** Words of a key (camelCase, snake_case, kebab-case) that mark a secret. */
const SENSITIVE_KEY_WORDS: ReadonlySet<string> = new Set([
	"auth",
	"pwd",
	"otp",
	"hash",
	"key",
	"pin",
	"cvc",
	"cvv",
]);

/** Keys the kit sets itself that look sensitive but are safe to store. */
const SAFE_KEYS: ReadonlySet<string> = new Set([
	"impersonatedBy",
	// A keyed HMAC of a failed sign-in's identifier — no secret, no email.
	"identifierHash",
	"displayPrefix",
]);

const keyWords = (key: string) =>
	key
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.split(/[\s_.-]+/)
		.map((word) => word.toLowerCase())
		.filter(Boolean);

/**
 * Whether a metadata/detail key looks like it holds a secret — dropped
 * before any sink, at every depth and whatever the event's schema says:
 * passwords, tokens, secrets, key material (`apiKey`, `accessKey`,
 * `signingKey`, a name ending in `key`), auth headers, signatures, OTPs,
 * JWTs, hashes, cookies and sessions. `SAFE_KEYS` are known-safe.
 */
export function isSensitiveAuditKey(key: string): boolean {
	if (SAFE_KEYS.has(key)) return false;
	if (SENSITIVE_METADATA_KEY.test(key)) return true;
	return keyWords(key).some((word) => SENSITIVE_KEY_WORDS.has(word));
}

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
			.filter(([key]) => !isSensitiveAuditKey(key))
			.map(([key, v]) => [key, capValue(v, maxString, depth + 1)]),
	);
}

/** What a call site describes; stored together in the row's `metadata`. */
export type AuditPayload = {
	details?: Record<string, unknown>;
	changes?: Record<string, AuditChange>;
	targetLabel?: string | null;
};

/** One changed field: its value before and after. */
export type AuditChange = { from: unknown; to: unknown };

type Schema = AuditEventDefinition["details"];

/** `value` as `type`, or `undefined` when it is not one (dropped). */
function coerce(
	value: unknown,
	type: AuditDetailType,
	maxString: number,
): unknown {
	switch (type) {
		case "string":
			return typeof value === "string"
				? capValue(value, maxString, 1)
				: undefined;
		case "number":
			return typeof value === "number" && Number.isFinite(value)
				? value
				: undefined;
		case "boolean":
			return typeof value === "boolean" ? value : undefined;
		case "date": {
			const date =
				value instanceof Date
					? value
					: typeof value === "string"
						? new Date(value)
						: null;
			return date && !Number.isNaN(date.getTime())
				? date.toISOString()
				: undefined;
		}
		case "list":
			return Array.isArray(value)
				? value
						.filter((v) => typeof v === "string" || typeof v === "number")
						.slice(0, 50)
						.map((v) => capValue(v, maxString, 1))
				: undefined;
		default:
			return capValue(value, maxString, 1);
	}
}

const isSensitiveKey = isSensitiveAuditKey;

/**
 * Fields of `values` the schema allows, typed and capped. Without a
 * schema (kit-reviewed prefix events) every non-secret key passes.
 */
function allowed(
	values: Record<string, unknown>,
	schema: Schema,
	dropped: string[],
	map: (value: unknown, type: AuditDetailType) => unknown,
): Record<string, unknown> {
	const kept: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(values)) {
		if (value === undefined) continue;
		const entry = schema ? schema[key] : "json";
		if (
			!entry ||
			isSensitiveKey(key) ||
			(AUDIT_RESERVED_DETAIL_KEYS as readonly string[]).includes(key)
		) {
			dropped.push(key);
			continue;
		}
		const out = map(value, schema ? auditDetailField(entry).type : "json");
		if (out === undefined) {
			dropped.push(key);
			continue;
		}
		kept[key] = out;
	}
	return kept;
}

const sameValue = (a: unknown, b: unknown) =>
	JSON.stringify(a) === JSON.stringify(b);

/**
 * The row's `metadata` as stored: the details the event allows (typed,
 * capped, never secret-looking keys), `changes` of allowlisted fields
 * whose value really changed, and the target's display label — replaced
 * by `{ truncated: true }` above the byte limit. Returns the dropped keys
 * so callers can warn in development.
 */
export function redactMetadata(
	payload: AuditPayload,
	definition: Pick<AuditEventDefinition, "details" | "changes">,
	limits: AuditConfig["limits"],
): { metadata: Record<string, unknown> | undefined; dropped: string[] } {
	const max = limits.maxStringLength;
	const dropped: string[] = [];
	const kept = payload.details
		? allowed(payload.details, definition.details, dropped, (v, type) =>
				type === "json" ? capValue(v, max, 1) : coerce(v, type, max),
			)
		: {};
	if (payload.changes) {
		const changes: Record<string, AuditChange> = {};
		const fields = allowed(
			payload.changes,
			definition.changes ?? {},
			dropped,
			(change, type) => {
				if (!change || typeof change !== "object") return undefined;
				const { from, to } = change as Partial<AuditChange>;
				const before = from == null ? null : coerce(from, type, max);
				const after = to == null ? null : coerce(to, type, max);
				if (before === undefined || after === undefined) return undefined;
				return { from: before, to: after };
			},
		);
		for (const [key, change] of Object.entries(fields)) {
			const { from, to } = change as AuditChange;
			if (!sameValue(from, to)) changes[key] = { from, to };
		}
		if (Object.keys(changes).length > 0) kept.changes = changes;
	}
	if (typeof payload.targetLabel === "string" && payload.targetLabel) {
		kept.targetLabel = capValue(payload.targetLabel, max, 1);
	}
	if (Object.keys(kept).length === 0) return { metadata: undefined, dropped };
	const bytes = new TextEncoder().encode(JSON.stringify(kept)).length;
	return {
		metadata: bytes > limits.maxMetadataBytes ? { truncated: true } : kept,
		dropped,
	};
}

/**
 * Which stored values of `definition`'s rows name a person — the detail
 * and change fields marked `personal`, and the target label of a
 * personal target.
 */
export function personalFieldsOf(
	definition: Pick<AuditEventDefinition, "details" | "changes" | "target">,
): { details: Set<string>; changes: Set<string>; targetLabel: boolean } {
	const pick = (schema: Schema) =>
		new Set(
			Object.entries(schema ?? {})
				.filter(([, entry]) => auditDetailField(entry).personal)
				.map(([key]) => key),
		);
	return {
		details: pick(definition.details),
		changes: pick(definition.changes),
		targetLabel: auditTargetOf(definition)?.personal ?? false,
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
 * when something is hashed: failed sign-in identifiers (missing secret →
 * a warning, identifiers are not kept) or a `pseudonymize` identity mode
 * (missing secret → the boot fails).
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
		usesAuditPseudonyms(config);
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

/** Whether `config` stores pseudonyms (`privacy.identity` "pseudonymize"). */
export function usesAuditPseudonyms(config: {
	privacy: Pick<AuditConfig["privacy"], "identity">;
}): boolean {
	return (
		config.privacy.identity.system === "pseudonymize" ||
		config.privacy.identity.org === "pseudonymize"
	);
}

/**
 * Whether identifiers can be hashed now: always outside production (dev
 * secret), in production only with a valid `AUDIT_HASH_SECRET`. Without
 * it, `failedSignInIdentifier: "hash"` falls back to "none" — the failed
 * sign-in is recorded without an identifier (`registerAuditSinks` warns
 * once at boot).
 */
export function canHashAuditIdentifiers(env: HashEnv = process.env): boolean {
	if (env.NODE_ENV !== "production") return true;
	return (env.AUDIT_HASH_SECRET?.trim() ?? "").length >= MIN_SECRET_LENGTH;
}

/**
 * Secret for pseudonyms: `AUDIT_HASH_SECRET` (read directly — @fuutu/logs
 * never imports @fuutu/env, see config.ts). `process.env` and the
 * `console.warn` below are explicit exceptions with their reasons in the
 * code-patterns guard (packages/test-utils/src/arch/code-patterns-guard.test.ts). Production never falls back:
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

const pseudonymValue = async (value: unknown) =>
	typeof value === "string" ? pseudonym(value) : null;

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

type PersonalFields = ReturnType<typeof personalFieldsOf>;
const NO_PERSONAL_FIELDS: PersonalFields = {
	details: new Set(),
	changes: new Set(),
	targetLabel: false,
};

/** Metadata keys that hold a person's id, email or an identifier hash. */
const PERSONAL_METADATA_KEY =
	/^(impersonatedBy|userId|actorId|memberId|email|identifierHash|.*(UserId|InvitationId|Email))$/;

/**
 * Applies a `privacy.identity` mode to a stored event:
 * - `keep`: unchanged.
 * - `pseudonymize`: every user-identifying value — actor, impersonator,
 *   user/member/invitation targets and a personal target's label,
 *   personal metadata ids, detail and change fields the catalog marks
 *   `personal` (an invitee's email), IP and user agent — becomes `anon_<HMAC>` (same value → same pseudonym, so rows
 *   still correlate; reversible only for whoever holds
 *   `AUDIT_HASH_SECRET` and the original value). `userId` is cleared
 *   (it references the user table).
 * - `anonymize`: the same fields are removed for good — no correlation.
 */
export async function applyIdentityMode<T extends AuditEvent>(
	event: T,
	mode: AuditIdentityMode,
	personal: PersonalFields = NO_PERSONAL_FIELDS,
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
		const personalTarget =
			personal.targetLabel ||
			(!!out.targetType && PERSONAL_TARGET_TYPES.has(out.targetType));
		for (const [key, value] of Object.entries(out.metadata)) {
			if (key === "targetLabel") {
				if (!personalTarget) metadata[key] = value;
				else if (mode === "pseudonymize" && typeof value === "string")
					metadata[key] = await pseudonym(value);
				continue;
			}
			if (key === "changes" && value && typeof value === "object") {
				const changes: Record<string, AuditChange> = {};
				for (const [field, change] of Object.entries(
					value as Record<string, AuditChange>,
				)) {
					if (!personal.changes.has(field)) changes[field] = change;
					else if (mode === "pseudonymize")
						changes[field] = {
							from: await pseudonymValue(change.from),
							to: await pseudonymValue(change.to),
						};
				}
				if (Object.keys(changes).length > 0) metadata[key] = changes;
				continue;
			}
			if (personal.details.has(key) && !PERSONAL_METADATA_KEY.test(key)) {
				if (mode === "pseudonymize" && typeof value === "string")
					metadata[key] = await pseudonym(value);
				continue;
			}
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

/** What an erasure request names: a person's email and/or account id. */
export type AuditErasureSubject = {
	email?: string | null;
	userId?: string | null;
};

/**
 * A stored row's `metadata` without the subject's personal data: the
 * target label, detail values (at any depth) and change sides equal to
 * the email (case-insensitive) or the account id are removed. Returns the
 * same object when nothing matched. Ids in `actorId`/`targetId` are not
 * touched here — the row keeps what happened, not who it was.
 */
export function scrubAuditMetadata(
	metadata: unknown,
	subject: AuditErasureSubject,
): { metadata: unknown; changed: boolean } {
	const email = subject.email?.trim().toLowerCase() || null;
	const userId = subject.userId || null;
	if (!metadata || typeof metadata !== "object" || (!email && !userId)) {
		return { metadata, changed: false };
	}
	let changed = false;
	const matches = (value: unknown) =>
		typeof value === "string" &&
		((email !== null && value.trim().toLowerCase() === email) ||
			(userId !== null && value === userId));
	const scrub = (value: unknown, depth: number): unknown => {
		if (Array.isArray(value)) {
			const kept = value.filter((item) => !matches(item));
			if (kept.length !== value.length) changed = true;
			return kept.map((item) => scrub(item, depth + 1));
		}
		if (!value || typeof value !== "object" || depth > MAX_DEPTH + 1) {
			return value;
		}
		const out: Record<string, unknown> = {};
		for (const [key, inner] of Object.entries(value)) {
			if (matches(inner)) {
				changed = true;
				continue;
			}
			out[key] = scrub(inner, depth + 1);
		}
		return out;
	};
	const record = { ...(metadata as Record<string, unknown>) };
	const changes = record.changes;
	if (changes && typeof changes === "object" && !Array.isArray(changes)) {
		const kept: Record<string, unknown> = {};
		for (const [field, change] of Object.entries(
			changes as Record<string, AuditChange>,
		)) {
			if (matches(change?.from) || matches(change?.to)) {
				changed = true;
				continue;
			}
			kept[field] = change;
		}
		if (Object.keys(kept).length > 0) record.changes = kept;
		else delete record.changes;
	}
	const result = scrub(record, 1);
	return changed ? { metadata: result, changed } : { metadata, changed };
}
