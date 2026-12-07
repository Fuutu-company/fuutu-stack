import { env } from "@fuutu/env/saas";
import { createLogger } from "@fuutu/logs";
import {
	isProviderRequestError,
	PaymentsDisabledError,
	type ProviderFailureKind,
	WebhookConfigError,
} from "@fuutu/payments";
import { getBaseUrl, getSafeRedirect } from "@fuutu/utils";
import { ORPCError } from "@orpc/server";

const log = createLogger({ scope: "api:payments" });

export function sanitizePaymentUrl(
	url: string | undefined,
): string | undefined {
	if (!url) return undefined;
	// getBaseUrl() yields localhost outside Vercel, which would reject legitimate return URLs.
	const base = env.NEXT_PUBLIC_SAAS_URL ?? env.BETTER_AUTH_URL ?? getBaseUrl();
	const safe = getSafeRedirect(url, { allowedOrigins: [base] });
	return safe.startsWith("/") ? `${base}${safe}` : safe;
}

const PROVIDER_FAILURE_CODE = {
	not_found: "PRECONDITION_FAILED",
	invalid_state: "CONFLICT",
	rejected: "BAD_REQUEST",
	unavailable: "SERVICE_UNAVAILABLE",
} as const satisfies Record<ProviderFailureKind, string>;

/**
 * Maps typed provider failures to generic client errors (501, 503, or by kind in `data.reason`);
 * details name env vars, so they go to the log only. Other errors are rethrown.
 */
export function throwIfPaymentsDisabled(err: unknown): never {
	if (err instanceof PaymentsDisabledError) {
		throw new ORPCError("NOT_IMPLEMENTED", {
			message: "Payments are not enabled on this deployment",
		});
	}
	if (err instanceof WebhookConfigError) {
		log.error("payment provider misconfigured", { err });
		throw new ORPCError("SERVICE_UNAVAILABLE", {
			message: "Payments are not configured",
			data: { reason: "not_configured" },
		});
	}
	if (isProviderRequestError(err)) {
		log.warn("payment provider request failed", {
			kind: err.kind,
			status: err.status,
			err: err.message,
		});
		throw new ORPCError(PROVIDER_FAILURE_CODE[err.kind], {
			message: "The payment provider could not complete this request",
			data: { reason: err.kind },
		});
	}
	throw err;
}

type PayerSource = { userId: string | null; metadata: unknown };

/** The checkout user of a purchase: `metadata.user_id`, else its user owner. */
export function payerId(purchase: PayerSource): string | null {
	const { metadata } = purchase;
	const fromMetadata =
		metadata && typeof metadata === "object" && !Array.isArray(metadata)
			? (metadata as Record<string, unknown>).user_id
			: undefined;
	return typeof fromMetadata === "string" && fromMetadata.length > 0
		? fromMetadata
		: purchase.userId;
}

/** `jane@acme.com` → `j***@acme.com`. */
export function maskEmail(email: string): string {
	const at = email.lastIndexOf("@");
	if (at < 1) return "***";
	return `${email[0]}***${email.slice(at)}`;
}
