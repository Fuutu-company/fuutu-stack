import type { ProviderFailureKind } from "@fuutu/payments";
import { ORPCError } from "@orpc/client";
import type { useTranslations } from "next-intl";

export type SeatLimit = { seatsTotal: number; upgradeUrl: string };

/** The seat cap when `err` is the API's seat-limit error, else null. */
export function seatLimitFromError(err: unknown): SeatLimit | null {
	if (!(err instanceof ORPCError) || err.code !== "PAYMENT_REQUIRED") {
		return null;
	}
	const data: unknown = err.data;
	if (typeof data !== "object" || data === null) return null;
	const { seatsTotal, upgradeUrl } = data as Record<string, unknown>;
	return typeof seatsTotal === "number" && typeof upgradeUrl === "string"
		? { seatsTotal, upgradeUrl }
		: null;
}

/** NOT_FOUND: missing, deleted or not the caller's (the API never tells those apart). */
export function isNotFound(err: unknown): boolean {
	return err instanceof ORPCError && err.code === "NOT_FOUND";
}

const IMPERSONATION_FORBIDDEN = "IMPERSONATION_FORBIDDEN";

/** Refused because the session is an impersonation (oRPC or Better Auth guard). */
export function isImpersonationForbidden(err: unknown): boolean {
	if (typeof err !== "object" || err === null) return false;
	if (err instanceof ORPCError) {
		const data: unknown = err.data;
		return (
			typeof data === "object" &&
			data !== null &&
			(data as Record<string, unknown>).code === IMPERSONATION_FORBIDDEN
		);
	}
	return (err as Record<string, unknown>).code === IMPERSONATION_FORBIDDEN;
}

function refusalCode(err: unknown): unknown {
	if (typeof err !== "object" || err === null) return undefined;
	if (err instanceof ORPCError) {
		const data: unknown = err.data;
		return typeof data === "object" && data !== null
			? (data as Record<string, unknown>).code
			: undefined;
	}
	return (err as Record<string, unknown>).code;
}

/** Map plan-gate errors (stable English server messages) to localized keys; else the caller's fallback. */
export function planGateMessage(
	err: unknown,
	t: ReturnType<typeof useTranslations>,
	fallbackKey: Parameters<ReturnType<typeof useTranslations>>[0],
): string {
	if (isImpersonationForbidden(err)) {
		return t("common.errors.impersonationForbidden");
	}
	// Passkeys, 2FA and API keys need a verified email (they outlive a password reset).
	if (refusalCode(err) === "EMAIL_NOT_VERIFIED") {
		return t("common.errors.verifyEmailFirst");
	}
	if (refusalCode(err) === "SESSION_NOT_FRESH") {
		return t("common.errors.reauthRequired");
	}
	const message = err instanceof Error ? err.message : "";
	if (message.includes("Limit exceeded")) {
		return t("common.errors.planLimitReached");
	}
	if (
		message.includes("not available on your plan") ||
		message.includes("requires a higher plan")
	) {
		return t("common.errors.planFeatureRequired");
	}
	return t(fallbackKey);
}

/** The user owns as many orgs as their plan allows. */
export function isOrganizationLimitError(err: unknown): boolean {
	const message = err instanceof Error ? err.message : "";
	return (
		message.includes("Limit exceeded") ||
		message.includes("Organization limit reached")
	);
}

/**
 * Better Auth's `organizationLimit` counts every membership; the plan's
 * `LIMITS[plan].organizations` counts owned orgs only.
 */
export function organizationLimitKey(
	err: unknown,
):
	| "organizations.list.membershipLimitReached"
	| "organizations.list.limitReachedTitle"
	| null {
	if (err instanceof ORPCError) {
		const data: unknown = err.data;
		if (
			typeof data === "object" &&
			data !== null &&
			(data as Record<string, unknown>).reason === "membership_limit"
		) {
			return "organizations.list.membershipLimitReached";
		}
	}
	return isOrganizationLimitError(err)
		? "organizations.list.limitReachedTitle"
		: null;
}

/** The slug was taken meanwhile (a create race past `checkSlug`). */
export function isSlugTakenError(err: unknown): boolean {
	if (!(err instanceof ORPCError) || err.code !== "CONFLICT") return false;
	const data: unknown = err.data;
	return (
		typeof data === "object" &&
		data !== null &&
		(data as Record<string, unknown>).reason === "slug_taken"
	);
}

const INVITATION_REFUSAL_KEY = {
	already_invited: "organizations.settings.inviteAlreadyInvited",
	already_member: "organizations.settings.inviteAlreadyMember",
	invalid_role: "organizations.settings.inviteInvalidRole",
	role_not_allowed: "organizations.settings.inviteRoleNotAllowed",
	not_allowed: "organizations.settings.inviteNotAllowed",
	invitation_limit: "organizations.settings.inviteLimitReached",
	invalid_email: "organizations.settings.inviteInvalidEmail",
} as const;

/** The browser's `type="email"` accepts addresses the API's Zod check refuses (e.g. `name@host`). */
function isInvalidEmailInput(err: ORPCError<string, unknown>): boolean {
	if (err.code !== "BAD_REQUEST") return false;
	const data: unknown = err.data;
	if (typeof data !== "object" || data === null) return false;
	const { issues } = data as Record<string, unknown>;
	return (
		Array.isArray(issues) &&
		issues.some(
			(issue: unknown) =>
				typeof issue === "object" &&
				issue !== null &&
				Array.isArray((issue as Record<string, unknown>).path) &&
				((issue as Record<string, unknown>).path as unknown[])[0] === "email",
		)
	);
}

export function invitationRefusalKey(
	err: unknown,
): (typeof INVITATION_REFUSAL_KEY)[keyof typeof INVITATION_REFUSAL_KEY] | null {
	if (!(err instanceof ORPCError)) return null;
	if (isInvalidEmailInput(err)) return INVITATION_REFUSAL_KEY.invalid_email;
	const data: unknown = err.data;
	if (typeof data !== "object" || data === null) return null;
	const { reason } = data as Record<string, unknown>;
	return typeof reason === "string" &&
		Object.hasOwn(INVITATION_REFUSAL_KEY, reason)
		? INVITATION_REFUSAL_KEY[reason as keyof typeof INVITATION_REFUSAL_KEY]
		: null;
}

const PROVIDER_FAILURE_KEY = {
	not_found: "errors.providerNotFound",
	invalid_state: "errors.providerStateConflict",
	rejected: "errors.providerRejected",
	unavailable: "errors.providerUnavailable",
} as const satisfies Record<ProviderFailureKind, string>;

function providerFailure(err: unknown): ProviderFailureKind | null {
	if (!(err instanceof ORPCError)) return null;
	const data: unknown = err.data;
	if (typeof data !== "object" || data === null) return null;
	const { reason } = data as Record<string, unknown>;
	return typeof reason === "string" &&
		Object.hasOwn(PROVIDER_FAILURE_KEY, reason)
		? (reason as ProviderFailureKind)
		: null;
}

const CHECKOUT_REFUSAL_KEY = {
	already_subscribed: "errors.alreadySubscribed",
	resume_instead: "errors.resumeInstead",
} as const;

function checkoutRefusalKey(
	err: unknown,
): (typeof CHECKOUT_REFUSAL_KEY)[keyof typeof CHECKOUT_REFUSAL_KEY] | null {
	if (!(err instanceof ORPCError)) return null;
	const data: unknown = err.data;
	if (typeof data !== "object" || data === null) return null;
	const { reason } = data as Record<string, unknown>;
	return typeof reason === "string" &&
		Object.hasOwn(CHECKOUT_REFUSAL_KEY, reason)
		? CHECKOUT_REFUSAL_KEY[reason as keyof typeof CHECKOUT_REFUSAL_KEY]
		: null;
}

function isPortalPayerOnly(err: unknown): boolean {
	if (!(err instanceof ORPCError)) return false;
	const data: unknown = err.data;
	return (
		typeof data === "object" &&
		data !== null &&
		(data as Record<string, unknown>).reason === "portal_payer_only"
	);
}

/** Provider off or misconfigured; an unreachable provider carries a failure reason instead. */
export function isPaymentsUnavailable(err: unknown): boolean {
	return (
		err instanceof ORPCError &&
		(err.code === "NOT_IMPLEMENTED" ||
			(err.code === "SERVICE_UNAVAILABLE" && providerFailure(err) === null))
	);
}

/** The `payments.*` key for a failed payments call, else null. */
export function paymentsErrorKey(
	err: unknown,
):
	| (typeof PROVIDER_FAILURE_KEY)[ProviderFailureKind]
	| "choosePlan.unavailable"
	| "errors.impersonationForbidden"
	| "errors.portalPayerOnly"
	| (typeof CHECKOUT_REFUSAL_KEY)[keyof typeof CHECKOUT_REFUSAL_KEY]
	| null {
	if (isImpersonationForbidden(err)) return "errors.impersonationForbidden";
	if (isPortalPayerOnly(err)) return "errors.portalPayerOnly";
	const refusal = checkoutRefusalKey(err);
	if (refusal) return refusal;
	const failure = providerFailure(err);
	if (failure) return PROVIDER_FAILURE_KEY[failure];
	return isPaymentsUnavailable(err) ? "choosePlan.unavailable" : null;
}

export function isAiCreditsExhausted(err: unknown): boolean {
	if (!(err instanceof ORPCError) || err.code !== "PAYMENT_REQUIRED") {
		return false;
	}
	const data: unknown = err.data;
	return (
		typeof data === "object" &&
		data !== null &&
		(data as Record<string, unknown>).meterKey === "ai_tokens"
	);
}

export type AiCreditsRefusal = {
	/** `memberLimit`: the member's cap is used up (the org may have credits); `insufficient`: fewer left than the request reserves. */
	reason: "memberLimit" | "insufficient" | "exhausted";
	/** Null from a server that does not say. */
	required: number | null;
	remaining: number | null;
};

export function aiCreditsRefusal(err: unknown): AiCreditsRefusal | null {
	if (!isAiCreditsExhausted(err) || !(err instanceof ORPCError)) return null;
	const data = err.data as Record<string, unknown>;
	const required = typeof data.required === "number" ? data.required : null;
	const remaining = typeof data.remaining === "number" ? data.remaining : null;
	const reason =
		data.memberLimit === true
			? "memberLimit"
			: remaining !== null && remaining > 0
				? "insufficient"
				: "exhausted";
	return { reason, required, remaining };
}
