import { countOrganizationMembers } from "@fuutu/db";
import {
	assertCheckoutAllowed,
	CheckoutRejectedError,
	resolvePaymentProvider,
} from "@fuutu/payments";
import {
	PLAN_IDS,
	PLANS,
	type Plan,
	paymentsConfig,
} from "@fuutu/payments/config";
import {
	getPlanNoTrialPriceId,
	getPlanPriceId,
} from "@fuutu/payments/config.server";
import { isPlanPurchasableBy } from "@fuutu/payments/plans";
import { PERMISSIONS } from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { audited } from "../../../orpc/middleware/audit";
import { createRateLimitMiddleware } from "../../../orpc/middleware/rate-limit";
import { authProcedure } from "../../../orpc/procedures";
import { sanitizePaymentUrl, throwIfPaymentsDisabled } from "../shared";

const MAX_CHECKOUT_SEATS = 1000;

const checkoutSchema = z.object({
	planId: z.enum(PLAN_IDS),
	interval: z.enum(["month", "year"]).optional(),
	organizationId: z.string().min(1).optional(),
	successUrl: z.string().optional(),
	cancelUrl: z.string().optional(),
	seats: z.number().int().min(1).max(MAX_CHECKOUT_SEATS).optional(),
	/** Buy now without the plan's trial. */
	skipTrial: z.boolean().optional(),
});

// The checkout must skip the trial but the plan has no no-trial product.
const TRIAL_UNAVAILABLE = "trial_unavailable";

export const createCheckout = authProcedure({
	org: { permission: PERMISSIONS.PAYMENT.CREATE, optional: true },
	denyImpersonation: true,
	sessionOnly: true,
})
	.use(createRateLimitMiddleware({ endpoint: "paymentsMutation" }))
	.route({
		method: "POST",
		path: "/payments/checkout",
		tags: ["Payments"],
		summary: "Create checkout link",
		description: "Creates a provider checkout URL for the given plan.",
	})
	.input(checkoutSchema)
	.use(
		audited<z.infer<typeof checkoutSchema>>("billing.checkout.started", {
			details: ({ input }) => ({
				planId: input.planId,
				interval: input.interval,
				seats: input.seats,
				kind: "plan",
			}),
		}),
	)
	.handler(async ({ input, context }) => {
		// Widened: the `as const` catalog narrows to the shipped plans.
		const plan: Plan = PLANS[input.planId];
		// `Plan.audience.purchase` is enforced here, not just hidden in the UI.
		const ownerKind = input.organizationId ? "organization" : "user";
		if (
			plan.billingType === "free" ||
			plan.billingType === "custom" ||
			!isPlanPurchasableBy(input.planId, ownerKind)
		) {
			throw new ORPCError("BAD_REQUEST", {
				message: "This plan is not available for checkout",
			});
		}
		const interval = input.interval ?? plan.interval ?? "month";
		// Non-seat plans are one unit, whatever the client sent.
		const seatBased = plan.seatBased === true;
		let seats = seatBased ? input.seats : undefined;
		// Fewer seats than members would leave members unpaid until the next membership change.
		if (
			seatBased &&
			input.organizationId &&
			paymentsConfig.seatSync === "members"
		) {
			const members = await countOrganizationMembers(input.organizationId);
			seats = Math.max(seats ?? 1, members);
		}
		// Add-ons need an active base, plus every `registerCheckoutGuard`; the owner mirrors the webhook's.
		let trial: boolean;
		try {
			({ trial } = await assertCheckoutAllowed({
				owner: input.organizationId
					? { organizationId: input.organizationId }
					: { userId: context.user.id },
				userId: context.user.id,
				planId: input.planId,
				interval,
				seats: seatBased ? seats : 1,
				skipTrial: input.skipTrial,
			}));
		} catch (err) {
			if (err instanceof CheckoutRejectedError) {
				// The brand matches across bundles, so only a string reason reaches the client.
				throw new ORPCError("PRECONDITION_FAILED", {
					message: "This plan can't be purchased right now",
					data: typeof err.reason === "string" ? { reason: err.reason } : {},
				});
			}
			throw err;
		}
		// Clients never pick the price; an unmapped plan or unset env var fails closed.
		const priceId = getPlanPriceId(input.planId, interval, { trial });
		if (!priceId) {
			throw new ORPCError("PRECONDITION_FAILED", {
				message: "Checkout is not configured for this plan",
			});
		}
		const isOneTime = plan.billingType === "one_time";
		const trialDays = trial ? plan.trialDays : undefined;
		try {
			const provider = resolvePaymentProvider();
			// Product-level trials (Creem): without a no-trial product the trial applies anyway.
			if (
				!trial &&
				!isOneTime &&
				plan.trialDays &&
				provider.trialsOnProduct &&
				!getPlanNoTrialPriceId(input.planId, interval)
			) {
				throw new ORPCError("PRECONDITION_FAILED", {
					message: "This plan can't be purchased right now",
					data: { reason: TRIAL_UNAVAILABLE },
				});
			}
			return await provider.createCheckoutLink({
				priceId,
				userId: context.user.id,
				organizationId: input.organizationId,
				successUrl: sanitizePaymentUrl(input.successUrl),
				cancelUrl: sanitizePaymentUrl(input.cancelUrl),
				seats,
				// Session email, never client input.
				customerEmail: context.user.email,
				...(isOneTime
					? { metadata: { mode: "payment" } }
					: { trial, ...(trialDays ? { trialDays } : {}) }),
			});
		} catch (err) {
			throwIfPaymentsDisabled(err);
		}
	});
