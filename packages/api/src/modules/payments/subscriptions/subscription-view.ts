/**
 * What a customer endpoint returns of a `Purchase` row — never `metadata`
 * (checkout details, support notes, admin ids), the provider customer id
 * or the webhook event id.
 */
export function toSubscriptionView(purchase: {
	id: string;
	type: string;
	status: string;
	provider: string;
	priceId: string;
	productId: string | null;
	subscriptionId: string | null;
	quantity: number;
	currentPeriodEnd: Date | null;
	userId: string | null;
	organizationId: string | null;
	createdAt: Date;
	updatedAt: Date;
}) {
	return {
		id: purchase.id,
		type: purchase.type,
		status: purchase.status,
		provider: purchase.provider,
		priceId: purchase.priceId,
		productId: purchase.productId,
		subscriptionId: purchase.subscriptionId,
		quantity: purchase.quantity,
		currentPeriodEnd: purchase.currentPeriodEnd,
		userId: purchase.userId,
		organizationId: purchase.organizationId,
		createdAt: purchase.createdAt,
		updatedAt: purchase.updatedAt,
	};
}
