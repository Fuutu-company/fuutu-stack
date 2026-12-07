import { db } from "../client";
import type {
	Prisma,
	Purchase,
	PurchaseStatus,
	PurchaseType,
} from "../generated/client";
import { assertSingleOwner } from "./owner";
import { withSerializationRetry } from "./transaction";

const ACTIVE_STATUSES: PurchaseStatus[] = ["ACTIVE", "TRIALING"];

export const getPurchasesByUserId = (userId: string) =>
	db.purchase.findMany({
		where: { userId },
		orderBy: [{ createdAt: "desc" }, { id: "asc" }],
	});

export const getPurchasesByOrganizationId = (organizationId: string) =>
	db.purchase.findMany({
		where: { organizationId },
		orderBy: [{ createdAt: "desc" }, { id: "asc" }],
	});

/** Purchases a user checked out: their own plus org purchases whose checkout metadata names them. */
export const getPurchasesCheckedOutByUser = (userId: string) =>
	db.purchase.findMany({
		where: {
			OR: [{ userId }, { metadata: { path: ["user_id"], equals: userId } }],
		},
		orderBy: [{ createdAt: "desc" }, { id: "asc" }],
	});

/** Access-gating filter: ACTIVE/TRIALING, plus SCHEDULED_CANCEL until currentPeriodEnd (self-heals a lost cancel event). */
export const accessGatingWhere = (
	now: Date = new Date(),
): Prisma.PurchaseWhereInput => ({
	type: "SUBSCRIPTION",
	OR: [
		{ status: { in: ACTIVE_STATUSES } },
		{ status: "SCHEDULED_CANCEL", currentPeriodEnd: { gt: now } },
	],
});

// With several access-gating subscriptions the newest wins deterministically.
const NEWEST_FIRST: Prisma.PurchaseOrderByWithRelationInput[] = [
	{ createdAt: "desc" },
	{ id: "asc" },
];

export const getActiveSubscriptionForUser = (userId: string) =>
	db.purchase.findFirst({
		where: { userId, ...accessGatingWhere() },
		orderBy: NEWEST_FIRST,
	});

export const getActiveSubscriptionForOrganization = (organizationId: string) =>
	db.purchase.findFirst({
		where: { organizationId, ...accessGatingWhere() },
		orderBy: NEWEST_FIRST,
	});

export type PurchaseOwner = { userId: string } | { organizationId: string };

/** Access-gating org subscriptions with the org's member count, for the seat reconcile. */
export const getOrganizationSeatSubscriptions = async () => {
	const rows = await db.purchase.findMany({
		where: {
			organizationId: { not: null },
			subscriptionId: { not: null },
			...accessGatingWhere(),
		},
		select: {
			id: true,
			organizationId: true,
			subscriptionId: true,
			provider: true,
			productId: true,
			priceId: true,
			quantity: true,
			organization: { select: { _count: { select: { members: true } } } },
		},
		orderBy: NEWEST_FIRST,
	});
	return rows.flatMap((row) =>
		row.organizationId && row.subscriptionId
			? [
					{
						purchaseId: row.id,
						organizationId: row.organizationId,
						subscriptionId: row.subscriptionId,
						provider: row.provider,
						productId: row.productId,
						priceId: row.priceId,
						quantity: row.quantity,
						memberCount: row.organization?._count.members ?? 0,
					},
				]
			: [],
	);
};

/** Every access-gating subscription of one owner, newest first. */
export const getActiveSubscriptionsForOwner = (owner: PurchaseOwner) =>
	db.purchase.findMany({
		where: {
			...("organizationId" in owner
				? { organizationId: owner.organizationId }
				: { userId: owner.userId }),
			...accessGatingWhere(),
		},
		orderBy: NEWEST_FIRST,
	});

/** Non-terminal subscriptions whose credits the provider sync manages; dunning ones count, so the owner is not treated as free. */
export const getCreditManagingSubscriptionsForOwner = (
	owner: PurchaseOwner,
	now: Date = new Date(),
) =>
	db.purchase.findMany({
		where: {
			...("organizationId" in owner
				? { organizationId: owner.organizationId }
				: { userId: owner.userId }),
			type: "SUBSCRIPTION",
			OR: [
				{ status: { in: ["ACTIVE", "TRIALING", "PAST_DUE", "PAUSED"] } },
				{ status: "SCHEDULED_CANCEL", currentPeriodEnd: { gt: now } },
			],
		},
		orderBy: NEWEST_FIRST,
	});

/** ACTIVE one-time plan purchase (lifetime); `productIds` exclude credit top-ups, which are one-time too. */
export const getActiveOneTimePlanPurchase = async (
	owner: PurchaseOwner,
	productIds: string[],
): Promise<Purchase | null> => {
	if (productIds.length === 0) return null;
	return db.purchase.findFirst({
		where: {
			...owner,
			type: "ONE_TIME",
			status: "ACTIVE",
			productId: { in: productIds },
		},
		orderBy: [{ createdAt: "desc" }, { id: "asc" }],
	});
};

export const getPurchaseByProviderSubscriptionId = (
	provider: string,
	subscriptionId: string,
) =>
	db.purchase.findUnique({
		where: { provider_subscriptionId: { provider, subscriptionId } },
	});

/** `Purchase.metadata` key of a one-time purchase's provider payment reference (refunds and disputes name it). */
export const PURCHASE_PAYMENT_REF_KEY = "fuutu_payment_ref";

export const getOneTimePurchaseByPaymentRef = (
	provider: string,
	paymentRef: string,
): Promise<Purchase | null> =>
	db.purchase.findFirst({
		where: {
			provider,
			type: "ONE_TIME",
			metadata: { path: [PURCHASE_PAYMENT_REF_KEY], equals: paymentRef },
		},
		orderBy: [{ createdAt: "desc" }, { id: "asc" }],
	});

/** Idempotency lookup by webhook event id (partial unique index). */
export const getPurchaseByCheckoutEventId = (
	provider: string,
	checkoutEventId: string,
): Promise<Purchase | null> =>
	db.purchase.findFirst({ where: { provider, checkoutEventId } });

/**
 * Trialing subscriptions ending in [now, windowEnd], for the reminder job. Org members come
 * unfiltered: SQL cannot exact-match the comma-separated role string, so callers filter for owners.
 */
export const getTrialingSubscriptions = (now: Date, windowEnd: Date) =>
	db.purchase.findMany({
		where: {
			type: "SUBSCRIPTION",
			status: "TRIALING",
			currentPeriodEnd: { gte: now, lte: windowEnd },
		},
		include: {
			user: { select: { locale: true } },
			organization: {
				select: {
					members: {
						select: {
							role: true,
							user: { select: { id: true, locale: true } },
						},
					},
				},
			},
		},
	});

export type CreatePurchaseInput = {
	type: PurchaseType;
	status: PurchaseStatus;
	provider: string;
	priceId: string;
	productId?: string | null;
	subscriptionId?: string | null;
	customerId?: string | null;
	quantity?: number;
	currentPeriodEnd?: Date | null;
	userId?: string | null;
	organizationId?: string | null;
	metadata?: unknown;
	/** Webhook event id of a one-time checkout (idempotency key). */
	checkoutEventId?: string | null;
};

export const createPurchase = (
	input: CreatePurchaseInput,
): Promise<Purchase> => {
	assertSingleOwner(input);
	return db.purchase.create({
		data: {
			type: input.type,
			status: input.status,
			provider: input.provider,
			priceId: input.priceId,
			productId: input.productId ?? null,
			subscriptionId: input.subscriptionId ?? null,
			customerId: input.customerId ?? null,
			quantity: input.quantity ?? 1,
			currentPeriodEnd: input.currentPeriodEnd ?? null,
			userId: input.userId ?? null,
			organizationId: input.organizationId ?? null,
			metadata: input.metadata as Prisma.InputJsonValue,
			checkoutEventId: input.checkoutEventId ?? null,
		},
	});
};

/** Creates a subscription unless the owner holds a live one of `provider` (`null`); Serializable, so parallel calls never both create. */
export const createExclusiveSubscriptionPurchase = (
	input: CreatePurchaseInput,
	now: Date = new Date(),
): Promise<Purchase | null> => {
	assertSingleOwner(input);
	return withSerializationRetry(() =>
		db.$transaction(
			async (tx) => {
				const live = await tx.purchase.count({
					where: {
						...(input.organizationId
							? { organizationId: input.organizationId }
							: { userId: input.userId }),
						type: "SUBSCRIPTION",
						provider: input.provider,
						OR: [
							{ status: { in: ["ACTIVE", "TRIALING"] } },
							{
								status: "SCHEDULED_CANCEL",
								currentPeriodEnd: { gt: now },
							},
						],
					},
				});
				if (live > 0) return null;
				return tx.purchase.create({
					data: {
						type: input.type,
						status: input.status,
						provider: input.provider,
						priceId: input.priceId,
						productId: input.productId ?? null,
						subscriptionId: input.subscriptionId ?? null,
						customerId: input.customerId ?? null,
						quantity: input.quantity ?? 1,
						currentPeriodEnd: input.currentPeriodEnd ?? null,
						userId: input.userId ?? null,
						organizationId: input.organizationId ?? null,
						metadata: input.metadata as Prisma.InputJsonValue,
						checkoutEventId: input.checkoutEventId ?? null,
					},
				});
			},
			{ isolationLevel: "Serializable" },
		),
	);
};

export type UpdatePurchaseInput = {
	id: string;
	status?: PurchaseStatus;
	priceId?: string;
	productId?: string | null;
	currentPeriodEnd?: Date | null;
	customerId?: string | null;
	quantity?: number;
	userId?: string | null;
	organizationId?: string | null;
	metadata?: unknown;
};

export const updatePurchase = (
	input: UpdatePurchaseInput,
): Promise<Purchase> => {
	if (input.userId && input.organizationId) assertSingleOwner(input);
	return db.purchase.update({
		where: { id: input.id },
		data: {
			...(input.status !== undefined && { status: input.status }),
			...(input.priceId !== undefined && { priceId: input.priceId }),
			...(input.productId !== undefined && { productId: input.productId }),
			...(input.currentPeriodEnd !== undefined && {
				currentPeriodEnd: input.currentPeriodEnd,
			}),
			...(input.customerId !== undefined && { customerId: input.customerId }),
			...(input.quantity !== undefined && { quantity: input.quantity }),
			...(input.userId !== undefined && { userId: input.userId }),
			...(input.organizationId !== undefined && {
				organizationId: input.organizationId,
			}),
			...(input.metadata !== undefined && {
				metadata: input.metadata as Prisma.InputJsonValue,
			}),
		},
	});
};

export const updatePaymentsCustomerId = (
	userId: string,
	customerId: string,
): Promise<void> =>
	db.user
		.update({
			where: { id: userId },
			data: { paymentsCustomerId: customerId },
		})
		.then(() => undefined);

export const getPurchaseById = (id: string) =>
	db.purchase.findUnique({ where: { id } });

/** Purchases of an owner under one provider, newest first. */
export const getPurchasesForOwnerByProvider = (
	owner: PurchaseOwner,
	provider: string,
) =>
	db.purchase.findMany({
		where: {
			provider,
			...("organizationId" in owner
				? { organizationId: owner.organizationId }
				: { userId: owner.userId }),
		},
		orderBy: [{ createdAt: "desc" }, { id: "desc" }],
	});

/** Subscriptions of one provider whose access ends in `[from, until)`. */
export const getSubscriptionsEndingBetween = (params: {
	provider: string;
	from: Date;
	until: Date;
}) =>
	db.purchase.findMany({
		where: {
			type: "SUBSCRIPTION",
			provider: params.provider,
			status: "SCHEDULED_CANCEL",
			currentPeriodEnd: { gte: params.from, lt: params.until },
		},
		orderBy: { currentPeriodEnd: "asc" },
	});

/** The user, or the org's owners and admins (exact match: the role string may hold several roles). */
export const getBillingNoticeRecipients = async (
	owner: PurchaseOwner,
): Promise<{ userId: string; locale: string | null }[]> => {
	if ("userId" in owner) {
		const user = await db.user.findUnique({
			where: { id: owner.userId },
			select: { id: true, locale: true },
		});
		return user ? [{ userId: user.id, locale: user.locale }] : [];
	}
	const members = await db.member.findMany({
		where: { organizationId: owner.organizationId },
		select: { role: true, user: { select: { id: true, locale: true } } },
	});
	return members
		.filter((m) =>
			m.role
				.split(",")
				.map((r) => r.trim())
				.some((r) => r === "owner" || r === "admin"),
		)
		.map((m) => ({ userId: m.user.id, locale: m.user.locale }));
};
