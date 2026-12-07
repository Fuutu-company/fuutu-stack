/**
 * Billing extension points; register once at server startup (`registerApp()` in
 * `apps/saas/src/server-init.ts`). No runtime imports, to avoid an import cycle.
 * State lives on `globalThis`: Next.js evaluates this module once per bundle.
 * Docs: payments/entitlements
 */
import type { getPurchasesByUserId, PurchaseOwner } from "@fuutu/db";
import type { PlanId } from "./config";
import type { Entitlement } from "./entitlements";

/** `defaults` runs the kit's live computation — call it to build on it. */
export type EntitlementResolverFn = (
	ownerId: string,
	defaults: () => Promise<Entitlement>,
) => Promise<Entitlement>;

/**
 * Applies wherever the kit reads entitlements (incl. `authProcedure` gates), but
 * not to direct `resolveActivePlan` / `getPlanLimit` calls in app code.
 */
export type EntitlementResolver = {
	/** Replaces the computation behind `getOrgEntitlement`. */
	org?: EntitlementResolverFn;
	/** Replaces the personal (no active org) path of `getUserEntitlement`. */
	user?: EntitlementResolverFn;
};

interface ExtensionRegistry {
	entitlementResolver: EntitlementResolver | null;
	purchaseChangedHandlers: Set<PurchaseChangedHandler>;
	supersedePolicy?: SupersedePolicy | null;
	checkoutGuards?: Set<CheckoutGuard>;
	trialEligibilityPolicy?: TrialEligibilityPolicy | null;
	seatGate?: SeatGate | null;
}

const REGISTRY_KEY = Symbol.for("fuutu.payments.extensions");

function registry(): ExtensionRegistry {
	const scope = globalThis as typeof globalThis & {
		[REGISTRY_KEY]?: ExtensionRegistry;
	};
	scope[REGISTRY_KEY] ??= {
		entitlementResolver: null,
		purchaseChangedHandlers: new Set(),
	};
	return scope[REGISTRY_KEY];
}

/** Replace the live entitlement computation for the covered scopes; `null` restores the default. */
export function registerEntitlementResolver(
	resolver: EntitlementResolver | null,
): void {
	registry().entitlementResolver = resolver;
}

export function getEntitlementResolver(): EntitlementResolver | null {
	return registry().entitlementResolver;
}

export type PurchaseChangedHandler = (
	owner: PurchaseOwner,
) => void | Promise<void>;

/**
 * Run `handler` after webhook sync writes a purchase. A throw fails the delivery
 * (provider retry) and redeliveries re-notify, so handlers must be idempotent.
 * Returns an unsubscribe function.
 */
export function onPurchaseChanged(handler: PurchaseChangedHandler): () => void {
	const { purchaseChangedHandlers } = registry();
	purchaseChangedHandlers.add(handler);
	return () => {
		purchaseChangedHandlers.delete(handler);
	};
}

export async function notifyPurchaseChanged(
	userId: string | null,
	organizationId: string | null,
): Promise<void> {
	const owner: PurchaseOwner | null = organizationId
		? { organizationId }
		: userId
			? { userId }
			: null;
	if (!owner) return;
	for (const handler of registry().purchaseChangedHandlers) {
		await handler(owner);
	}
}

export type ActivatedSubscription = {
	/** `null` when the product maps to no plan in `PLANS`. */
	planId: PlanId | null;
	productId: string;
	subscriptionId: string;
	owner: PurchaseOwner;
};

/** Another ACTIVE/TRIALING subscription of the same owner. */
export type ExistingSubscription = {
	planId: PlanId | null;
	productId: string | null;
	subscriptionId: string;
	purchaseId: string;
	status: string;
};

/**
 * `true`: the kit cancels `existing` at its provider. `defaults`: plans replace
 * each other, add-ons stack. A throw fails the delivery before the new
 * subscription is recorded.
 */
export type SupersedePolicy = (
	activated: ActivatedSubscription,
	existing: ExistingSubscription,
	defaults: () => boolean,
) => boolean | Promise<boolean>;

/**
 * Decide which other subscriptions a new activation cancels; `null` restores the
 * default. Runs on activations only — a base ending does not cancel its add-ons.
 */
export function registerSupersedePolicy(policy: SupersedePolicy | null): void {
	registry().supersedePolicy = policy;
}

export function getSupersedePolicy(): SupersedePolicy | null {
	return registry().supersedePolicy ?? null;
}

type StoredPurchase = Awaited<ReturnType<typeof getPurchasesByUserId>>[number];

export type OwnerPurchase = StoredPurchase & {
	/** `null` when the product maps to no plan (e.g. a credit top-up). */
	planId: PlanId | null;
	/** Grants access now: ACTIVE/TRIALING, or SCHEDULED_CANCEL in its period. */
	grantsAccess: boolean;
};

export type CheckoutGuardContext = {
	/** Organization when one is passed. */
	owner: PurchaseOwner;
	userId: string;
	planId: PlanId;
	interval: "month" | "year";
	seats?: number;
	skipTrial: boolean;
	/** Whether this checkout gets the plan's trial. */
	trial: boolean;
	/** Newest first. */
	existingPurchases: readonly OwnerPurchase[];
	/** Every purchase `userId` checked out, own and organizations', newest first. */
	checkoutUserPurchases: readonly OwnerPurchase[];
};

/**
 * Throw `CheckoutRejectedError` to refuse a checkout (PRECONDITION_FAILED with
 * `data.reason`); any other error fails it generically (500).
 */
export type CheckoutGuard = (ctx: CheckoutGuardContext) => void | Promise<void>;

/** Add a guard run before every plan checkout, after the kit's own checks. Returns an unsubscribe function. */
export function registerCheckoutGuard(guard: CheckoutGuard): () => void {
	const scope = registry();
	scope.checkoutGuards ??= new Set();
	const guards = scope.checkoutGuards;
	guards.add(guard);
	return () => {
		guards.delete(guard);
	};
}

export function getCheckoutGuards(): CheckoutGuard[] {
	return [...(registry().checkoutGuards ?? [])];
}

export type TrialEligibilityContext = Omit<CheckoutGuardContext, "trial">;

/**
 * `true` = this checkout gets the trial. Consulted only when the plan has
 * `trialDays` and no `skipTrial` — it can deny a trial, never add one.
 */
export type TrialEligibilityPolicy = (
	ctx: TrialEligibilityContext,
	defaults: () => boolean,
) => boolean | Promise<boolean>;

/**
 * Decide which checkouts get the trial; runs before the checkout guards (`ctx.trial`).
 * `null` restores the default.
 */
export function registerTrialEligibilityPolicy(
	policy: TrialEligibilityPolicy | null,
): void {
	registry().trialEligibilityPolicy = policy;
}

export function getTrialEligibilityPolicy(): TrialEligibilityPolicy | null {
	return registry().trialEligibilityPolicy ?? null;
}

export type SeatGateContext = {
	organizationId: string;
	/** Members, plus pending invitations for `"invitation"`. */
	usedSeats: number;
	/** `null` = unlimited. */
	seatsTotal: number | null;
	/** `"member"`: direct add / invitation accept; `"invitation"`: invite. */
	purpose: "member" | "invitation";
};

/** The seat cap for this change (`null` = unlimited); reaching it refuses with 402. */
export type SeatGate = (
	ctx: SeatGateContext,
	defaults: () => number | null,
) => number | null | Promise<number | null>;

/** Decide the seat cap for new members and invitations; `null` restores `seatsTotal`. */
export function registerSeatGate(gate: SeatGate | null): void {
	registry().seatGate = gate;
}

export function getSeatGate(): SeatGate | null {
	return registry().seatGate ?? null;
}
