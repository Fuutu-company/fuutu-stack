import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Error helpers of the SaaS app (`apps/saas/src/lib/api-error.ts`): a
 * refusal because support is impersonating the user (oRPC
 * `denyImpersonation`, Better Auth's `IMPERSONATION_FORBIDDEN` guard) gets
 * its own message instead of the generic "failed" fallback.
 */

const SAAS = join(import.meta.dirname, "../../../../apps/saas");
const API_ERROR = join(SAAS, "src/lib/api-error.ts");
const resolveFromApp = createRequire(join(SAAS, "package.json")).resolve;

type Translate = (key: string) => string;
type ApiError = {
	isImpersonationForbidden: (err: unknown) => boolean;
	paymentsErrorKey: (err: unknown) => string | null;
	planGateMessage: (err: unknown, t: Translate, fallbackKey: string) => string;
	invitationRefusalKey: (err: unknown) => string | null;
	organizationLimitKey: (err: unknown) => string | null;
	isSlugTakenError: (err: unknown) => boolean;
	aiCreditsRefusal: (err: unknown) => {
		reason: "memberLimit" | "insufficient" | "exhausted";
		required: number | null;
		remaining: number | null;
	} | null;
};
type ErrorCtor = new (
	code: string,
	options?: { message?: string; data?: unknown },
) => Error;

const { ORPCError } = (await import(
	/* @vite-ignore */ resolveFromApp("@orpc/client")
)) as { ORPCError: ErrorCtor };
const apiError = (await import(/* @vite-ignore */ API_ERROR)) as ApiError;

/** What `denyImpersonation` sends over the wire. */
const impersonationRefusal = () =>
	new ORPCError("FORBIDDEN", {
		message: "Not allowed while impersonating a user",
		data: { code: "IMPERSONATION_FORBIDDEN" },
	});

/** `res.error` of a Better Auth client call refused by the guard. */
const betterAuthRefusal = {
	code: "IMPERSONATION_FORBIDDEN",
	status: 403,
	message: "Not allowed while impersonating a user",
};

const t: Translate = (key) => `t:${key}`;

describe("isImpersonationForbidden", () => {
	it("recognises the oRPC refusal", () => {
		expect(apiError.isImpersonationForbidden(impersonationRefusal())).toBe(
			true,
		);
	});

	it("recognises Better Auth's refusal", () => {
		expect(apiError.isImpersonationForbidden(betterAuthRefusal)).toBe(true);
	});

	it("leaves other 403s alone", () => {
		expect(
			apiError.isImpersonationForbidden(
				new ORPCError("FORBIDDEN", { message: "Insufficient permissions" }),
			),
		).toBe(false);
		expect(
			apiError.isImpersonationForbidden({ code: "FORBIDDEN", status: 403 }),
		).toBe(false);
		expect(apiError.isImpersonationForbidden(null)).toBe(false);
	});
});

describe("paymentsErrorKey", () => {
	it("maps an impersonation refusal to its own payments message", () => {
		expect(apiError.paymentsErrorKey(impersonationRefusal())).toBe(
			"errors.impersonationForbidden",
		);
	});

	it("says only the payer may open the org's billing portal", () => {
		expect(
			apiError.paymentsErrorKey(
				new ORPCError("PRECONDITION_FAILED", {
					message: "Only the member who pays can open the billing portal",
					data: { reason: "portal_payer_only", payer: "j***@acme.com" },
				}),
			),
		).toBe("errors.portalPayerOnly");
	});

	it("says an active same-plan checkout is already subscribed", () => {
		expect(
			apiError.paymentsErrorKey(
				new ORPCError("PRECONDITION_FAILED", {
					message: "This plan can't be purchased right now",
					data: { reason: "already_subscribed" },
				}),
			),
		).toBe("errors.alreadySubscribed");
	});

	it("points a cancel-scheduled same-plan checkout to resuming it", () => {
		expect(
			apiError.paymentsErrorKey(
				new ORPCError("PRECONDITION_FAILED", {
					message: "This plan can't be purchased right now",
					data: { reason: "resume_instead" },
				}),
			),
		).toBe("errors.resumeInstead");
	});

	it("still falls back to the caller's key for other failures", () => {
		expect(
			apiError.paymentsErrorKey(new ORPCError("INTERNAL_SERVER_ERROR")),
		).toBeNull();
	});
});

describe("planGateMessage", () => {
	it("says the action is closed while impersonating", () => {
		expect(
			apiError.planGateMessage(impersonationRefusal(), t, "apiKeys.failed"),
		).toBe("t:common.errors.impersonationForbidden");
		expect(
			apiError.planGateMessage(betterAuthRefusal, t, "apiKeys.failed"),
		).toBe("t:common.errors.impersonationForbidden");
	});

	it("keeps the fallback for an unrelated error", () => {
		expect(
			apiError.planGateMessage(new Error("boom"), t, "apiKeys.failed"),
		).toBe("t:apiKeys.failed");
	});
});

/** What oRPC sends when the invite input fails Zod (`neu@test`, no TLD). */
const invalidEmailInput = (path: string[] = ["email"]) =>
	new ORPCError("BAD_REQUEST", {
		message: "Input validation failed",
		data: {
			issues: [
				{
					origin: "string",
					code: "invalid_format",
					format: "email",
					path,
					message: "Invalid email address",
				},
			],
		},
	});

describe("invitationRefusalKey", () => {
	it("maps the server's refusal reason", () => {
		expect(
			apiError.invitationRefusalKey(
				new ORPCError("CONFLICT", {
					message: "This email already has a pending invitation",
					data: { reason: "already_invited" },
				}),
			),
		).toBe("organizations.settings.inviteAlreadyInvited");
	});

	// Regression: an address the browser accepts but the API's Zod check
	// rejects (no dotted TLD) showed the generic "Action failed".
	it("says the email is invalid when the API rejects the email input", () => {
		expect(apiError.invitationRefusalKey(invalidEmailInput())).toBe(
			"organizations.settings.inviteInvalidEmail",
		);
	});

	it("leaves input errors on other fields to the caller", () => {
		expect(
			apiError.invitationRefusalKey(invalidEmailInput(["organizationId"])),
		).toBeNull();
		expect(
			apiError.invitationRefusalKey(new ORPCError("INTERNAL_SERVER_ERROR")),
		).toBeNull();
	});
});

// Review P2: LIMITS[plan].organizations counts owned orgs (the form shows
// the quota); Better Auth's organizationLimit counts every membership —
// its refusal gets its own message.
describe("organizationLimitKey", () => {
	it("tells the plan's owned-org limit from Better Auth's membership limit", () => {
		expect(
			apiError.organizationLimitKey(
				new ORPCError("FORBIDDEN", { message: "Limit exceeded (5/5)" }),
			),
		).toBe("organizations.list.limitReachedTitle");
		expect(
			apiError.organizationLimitKey(
				new ORPCError("FORBIDDEN", {
					message: "Organization limit reached",
					data: { reason: "membership_limit" },
				}),
			),
		).toBe("organizations.list.membershipLimitReached");
		expect(
			apiError.organizationLimitKey(new ORPCError("FORBIDDEN")),
		).toBeNull();
	});
});

/**
 * Why the chat was refused AI credits (QA B09): an admin's cap on the
 * member — not the org's credits — showed "You are out of AI credits · Top
 * up"; a request that needed more than the 1,243 credits left said "used
 * up". The 402's data tells them apart.
 */
describe("aiCreditsRefusal", () => {
	const refusal = (data: unknown) =>
		new ORPCError("PAYMENT_REQUIRED", {
			message: "AI credits exhausted",
			data,
		});

	it("the member's cap set by an admin", () => {
		expect(
			apiError.aiCreditsRefusal(
				refusal({
					meterKey: "ai_tokens",
					memberLimit: true,
					required: 300,
					remaining: 0,
				}),
			),
		).toEqual({ reason: "memberLimit", required: 300, remaining: 0 });
	});

	it("credits left, but fewer than the request needs", () => {
		expect(
			apiError.aiCreditsRefusal(
				refusal({ meterKey: "ai_tokens", required: 3_400, remaining: 1_243 }),
			),
		).toEqual({ reason: "insufficient", required: 3_400, remaining: 1_243 });
	});

	it("nothing left", () => {
		expect(
			apiError.aiCreditsRefusal(
				refusal({ meterKey: "ai_tokens", required: 20, remaining: 0 }),
			),
		).toEqual({ reason: "exhausted", required: 20, remaining: 0 });
	});

	it("an older server without the amounts: used up", () => {
		expect(
			apiError.aiCreditsRefusal(refusal({ meterKey: "ai_tokens" })),
		).toEqual({ reason: "exhausted", required: null, remaining: null });
	});

	it("not an AI credit refusal: null", () => {
		expect(
			apiError.aiCreditsRefusal(refusal({ seatsTotal: 3, upgradeUrl: "/x" })),
		).toBeNull();
		expect(apiError.aiCreditsRefusal(new ORPCError("FORBIDDEN"))).toBeNull();
	});
});

// QA B4-1: a slug taken meanwhile (a create race) answers CONFLICT with
// `data.reason: "slug_taken"` — the create form shows it on the slug field.
describe("isSlugTakenError", () => {
	it("recognises the API's slug refusal, nothing else", () => {
		expect(
			apiError.isSlugTakenError(
				new ORPCError("CONFLICT", {
					message: "Organization slug is taken",
					data: { reason: "slug_taken" },
				}),
			),
		).toBe(true);
		expect(
			apiError.isSlugTakenError(
				new ORPCError("CONFLICT", { data: { reason: "already_invited" } }),
			),
		).toBe(false);
		expect(
			apiError.isSlugTakenError(
				new ORPCError("FORBIDDEN", { data: { reason: "membership_limit" } }),
			),
		).toBe(false);
		expect(apiError.isSlugTakenError(new Error("boom"))).toBe(false);
	});
});
