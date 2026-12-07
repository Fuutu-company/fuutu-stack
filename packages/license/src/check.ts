import { KIT_NAME, KIT_VERSION } from "@fuutu/config";
import { env } from "@fuutu/env/saas";
import { createLogger } from "@fuutu/logs";
import { hashLicenseKey } from "./hash";
import type { CheckLicenseOptions, LicenseMode, LicenseStatus } from "./types";

const log = createLogger({ scope: "license" });

const DEFAULT_ENDPOINT = "https://app.fuutustack.com/api/license/validate";
const DEFAULT_TIMEOUT_MS = 5_000;
/** A freshly purchased key starts working on the next restart. */
const CACHE_TTL_MS = 60 * 60 * 1_000;
/** Short, so a boot blip does not pin `mode: "oss"` for an hour. */
const FAILURE_TTL_MS = 5 * 60 * 1_000;

let cached: { at: number; status: LicenseStatus; ttlMs: number } | null = null;
/** Last paid status: a validator outage keeps it; only 401/403 or an invalid body ends it. */
let lastValidated: LicenseStatus | null = null;

/**
 * Validate the configured key against the Fuutu license endpoint. Fails soft:
 * never throws, falls back to `mode: "oss"`. The cache is global, not keyed on
 * key or endpoint. Docs: licensing/model
 *
 *   POST {endpoint} { "key", "kitName", "kitVersion" }
 *   200 → { "mode": "pro" | "enterprise", "valid": true } · 401/403 → { "valid": false, "reason" }
 */
export async function checkLicense(
	options: CheckLicenseOptions = {},
): Promise<LicenseStatus> {
	const now = Date.now();
	if (!options.force && cached && now - cached.at < cached.ttlMs) {
		return cached.status;
	}

	// `||`, not `??`: an empty or whitespace-only override falls back to the env key.
	const licenseKey =
		(options.licenseKey || "").trim() || (env.FUUTU_LICENSE_KEY || "").trim();
	const licenseKeyHash = hashLicenseKey(licenseKey);

	// No key configured → OSS mode. This is a legitimate, supported state
	// under LICENSE.md §3 (Eligible Users). Do not call the endpoint.
	if (!licenseKey) {
		const status: LicenseStatus = {
			mode: "oss",
			valid: true,
			checkedAt: new Date(now).toISOString(),
			licenseKeyHash,
		};
		cached = { at: now, status, ttlMs: CACHE_TTL_MS };
		return status;
	}

	const endpoint =
		options.endpoint ?? env.FUUTU_LICENSE_ENDPOINT ?? DEFAULT_ENDPOINT;
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

	try {
		// Covers the body read too, unlike an AbortController cleared after headers.
		const res = await fetch(endpoint, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				key: licenseKey,
				kitName: KIT_NAME,
				kitVersion: KIT_VERSION,
			}),
			signal: AbortSignal.timeout(timeoutMs),
			// A 307/308 would re-POST the raw license key to another host.
			redirect: "error",
		});

		if (res.status === 429 || res.status >= 500) {
			return unavailable(
				licenseKeyHash,
				now,
				`HTTP ${res.status}`,
				retryAfterMs(res.headers.get("retry-after"), now),
			);
		}
		if (!res.ok) {
			return fallback(licenseKeyHash, now, `HTTP ${res.status}`);
		}

		const body = (await res.json().catch(() => null)) as {
			mode?: string;
			valid?: boolean;
			reason?: string;
		} | null;

		// A contradictory "oss" on 200 is invalid too.
		if (
			body?.valid !== true ||
			(body.mode !== "pro" && body.mode !== "enterprise")
		) {
			return fallback(
				licenseKeyHash,
				now,
				typeof body?.reason === "string" ? body.reason : "invalid response",
			);
		}

		const status: LicenseStatus = {
			mode: body.mode,
			valid: true,
			checkedAt: new Date(now).toISOString(),
			licenseKeyHash,
		};
		cached = { at: now, status, ttlMs: CACHE_TTL_MS };
		lastValidated = status;
		return status;
	} catch (err) {
		const reason = err instanceof Error ? err.message : "network error";
		return unavailable(licenseKeyHash, now, reason, undefined);
	}
}

/** `Retry-After` (seconds or HTTP date) in ms, capped at the success TTL. */
function retryAfterMs(header: string | null, now: number): number | undefined {
	if (!header) return undefined;
	const seconds = Number(header);
	const ms = Number.isFinite(seconds)
		? seconds * 1_000
		: Date.parse(header) - now;
	if (!Number.isFinite(ms) || ms <= 0) return undefined;
	return Math.min(ms, CACHE_TTL_MS);
}

/** Validator could not answer: keep this key's last validated status, else oss. */
function unavailable(
	licenseKeyHash: string,
	now: number,
	reason: string,
	retryAfter: number | undefined,
): LicenseStatus {
	const ttlMs = retryAfter ?? FAILURE_TTL_MS;
	if (lastValidated?.licenseKeyHash === licenseKeyHash) {
		log.warn(
			"license validator unavailable — keeping the last validated mode",
			{
				reason,
			},
		);
		cached = { at: now, status: lastValidated, ttlMs };
		return lastValidated;
	}
	return fallback(licenseKeyHash, now, reason, ttlMs);
}

function fallback(
	licenseKeyHash: string,
	now: number,
	reason: string,
	ttlMs: number = FAILURE_TTL_MS,
): LicenseStatus {
	log.warn("license check failed — falling back to oss mode", { reason });
	if (lastValidated?.licenseKeyHash === licenseKeyHash) lastValidated = null;
	const status: LicenseStatus = {
		mode: "oss",
		valid: false,
		checkedAt: new Date(now).toISOString(),
		licenseKeyHash,
		reason,
	};
	cached = { at: now, status, ttlMs };
	return status;
}

/** Cached mode, never touches the network; `checkLicense()` at boot fills the cache. */
export function getLicenseMode(): LicenseMode {
	return cached?.status.mode ?? "oss";
}

export function __resetLicenseCache(): void {
	cached = null;
	lastValidated = null;
}
