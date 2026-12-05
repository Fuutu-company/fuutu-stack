import type { ProviderFailureKind } from "@fuutu/payments";
import { ORPCError } from "@orpc/client";
import type { useTranslations } from "next-intl";

export type SeatLimit = { seatsTotal: number; upgradeUrl: string };

/**
 * The org's seat cap when `err` is the API's typed seat-limit error
 * (`PAYMENT_REQUIRED`, data `{ seatsTotal, upgradeUrl }`), else null.
 */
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

/**
 * True when the API answered NOT_FOUND — the record is missing, deleted or
 * not the caller's (the API never tells those apart).
 */
export function isNotFound(err: unknown): boolean {
	return err instanceof ORPCError && err.code === "NOT_FOUND";
}

/** Code of a refusal because support is impersonating the user. */
const IMPERSONATION_FORBIDDEN = "IMPERSONATION_FORBIDDEN";

/**
 * True when the API refused because the session is an impersonation —
 * oRPC `denyImpersonation` (`data.code`) or Better Auth's guard
 * (`res.error.code`, or a thrown error carrying it).
 */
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

/**
 * The stable refusal code of an API error — oRPC `data.code` or Better
 * Auth's `code` (`res.error`, or a thrown error carrying it).
 */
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

/**
 * Map an API error to a localized message. The API's authorize middleware
 * reports plan gates with stable English messages ("Limit exceeded (n/m)",
 * "not available on your plan") — those must be translated client-side,
 * so this maps them to `common.errors.*` keys instead of leaking raw
 * server strings. Everything else falls back to the caller's generic key.
 */
export function planGateMessage(
	err: unknown,
	t: ReturnType<typeof useTranslations>,
	fallbackKey: Parameters<ReturnType<typeof useTranslations>>[0],
): string {
	if (isImpersonationForbidden(err)) {
		return t("common.errors.impersonationForbidden");
	}
	// Passkeys, 2FA and API keys need a verified email (they outlive a
	// password reset).
	if (refusalCode(err) === "EMAIL_NOT_VERIFIED") {
		return t("common.errors.verifyEmailFirst");
	}
	// API keys need a recent sign-in.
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

/**
 * True when `organizations.create` refused because the user owns as many
 * orgs as their plan allows (authorize middleware "Limit exceeded", or
 * Better Auth's `organizationLimit` as "Organization limit reached").
 */
export function isOrganizationLimitError(err: unknown): boolean {
	const message = err instanceof Error ? err.message : "";
	return (
		message.includes("Limit exceeded") ||
		message.includes("Organization limit reached")
	);
}

/**
 * The message key for a refused `organizations.create`, else null:
 * Better Auth's `organizationLimit` counts every membership (joined orgs
 * too, `data.reason: "membership_limit"`); the plan's
 * `LIMITS[plan].organizations` counts owned orgs only ("Limit exceeded").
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

/**
 * True when `organizations.create` refused because the slug was taken
 * meanwhile (a create race past `checkSlug`): CONFLICT with
 * `data.reason: "slug_taken"`.
 */
export function isSlugTakenError(err: unknown): boolean {
	if (!(err instanceof ORPCError) || err.code !== "CONFLICT") return false;
	const data: unknown = err.data;
	return (
		typeof data === "object" &&
		data !== null &&
		(data as Record<string, unknown>).reason === "slug_taken"
	);
}

/**
 * `organizations.settings.*` message of each invitation refusal the API
 * reports as `data.reason` (`toInvitationError` in `@fuutu/api`).
 */
const INVITATION_REFUSAL_KEY = {
	already_invited: "organizations.settings.inviteAlreadyInvited",
	already_member: "organizations.settings.inviteAlreadyMember",
	invalid_role: "organizations.settings.inviteInvalidRole",
	role_not_allowed: "organizations.settings.inviteRoleNotAllowed",
	not_allowed: "organizations.settings.inviteNotAllowed",
	invitation_limit: "organizations.settings.inviteLimitReached",
	invalid_email: "organizations.settings.inviteInvalidEmail",
} as const;

/**
 * True when oRPC's input validation rejected the `email` field — the
 * browser's `type="email"` accepts addresses the API's Zod check refuses
 * (e.g. `name@host` without a dotted TLD).
 */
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

/**
 * The message key for a refused invitation (already invited, already a
 * member, invalid email, …), else null — the caller shows its own fallback.
 */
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

/** `payments.*` message of each provider failure the API reports. */
const PROVIDER_FAILURE_KEY = {
	not_found: "errors.providerNotFound",
	invalid_state: "errors.providerStateConflict",
	rejected: "errors.providerRejected",
	unavailable: "errors.providerUnavailable",
} as const satisfies Record<ProviderFailureKind, string>;

/**
 * The provider failure behind a payments error (`data.reason`, set by the
 * API for a typed provider failure), else null.
 */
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

/** Checkout refusals that mean "you already have this plan". */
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

/** The org's billing portal is open to the member who pays only. */
function isPortalPayerOnly(err: unknown): boolean {
	if (!(err instanceof ORPCError)) return false;
	const data: unknown = err.data;
	return (
		typeof data === "object" &&
		data !== null &&
		(data as Record<string, unknown>).reason === "portal_payer_only"
	);
}

/**
 * True when a payments call failed because the deployment cannot take
 * payments — provider off (`NOT_IMPLEMENTED`) or misconfigured, e.g. a
 * missing or rejected API key (`SERVICE_UNAVAILABLE`). A provider that
 * can't be reached is a `SERVICE_UNAVAILABLE` too, but with a provider
 * failure reason — not this. The UI says so instead of a generic
 * "checkout failed".
 */
export function isPaymentsUnavailable(err: unknown): boolean {
	return (
		err instanceof ORPCError &&
		(err.code === "NOT_IMPLEMENTED" ||
			(err.code === "SERVICE_UNAVAILABLE" && providerFailure(err) === null))
	);
}

/**
 * The `payments.*` message key for a failed payments call: what the
 * provider said (unknown subscription, state changed, declined,
 * unreachable), that payments are not configured or that support is
 * impersonating the user; null for anything else — the caller shows its
 * own fallback.
 */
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

/**
 * True when the API refused an AI request because the caller's AI credit
 * meter is used up (`PAYMENT_REQUIRED`, data `{ meterKey: "ai_tokens" }`).
 */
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
	/**
	 * `memberLimit`: the member's cap or share an org admin set is used up
	 * (the org may still have credits); `insufficient`: credits are left,
	 * but fewer than the request reserves (prompt estimate plus web-search
	 * and image surcharges); `exhausted`: nothing left.
	 */
	reason: "memberLimit" | "insufficient" | "exhausted";
	/** Credits the request needed; null from a server that does not say. */
	required: number | null;
	/** Credits left; null from a server that does not say. */
	remaining: number | null;
};

/**
 * Why the API refused an AI request for credits (`PAYMENT_REQUIRED`, data
 * `{ meterKey: "ai_tokens", memberLimit?, required?, remaining? }`), else
 * null.
 */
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
