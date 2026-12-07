import { randomBytes } from "node:crypto";
import { db, type JsonValue } from "../client";
import type { WebhookDelivery } from "../generated/client";
import { withSerializationRetry } from "./transaction";

function generateSecret(): string {
	return randomBytes(32).toString("base64url");
}

export type CreatedWebhook = Awaited<ReturnType<typeof createWebhook>>;

export const createWebhook = async (
	organizationId: string,
	url: string,
	events: string[],
) => {
	const secret = generateSecret();
	const webhook = await db.webhook.create({
		data: { organizationId, url, events, secret },
	});
	return { ...webhook, secret };
};

/** Count check and insert in one Serializable transaction (no TOCTOU); `null` when the limit is reached. */
export const createWebhookWithinLimit = (params: {
	organizationId: string;
	url: string;
	events: string[];
	max: number | null;
}): Promise<CreatedWebhook | null> => {
	const { organizationId, url, events, max } = params;
	return withSerializationRetry(() =>
		db.$transaction(
			async (tx) => {
				const count = await tx.webhook.count({
					where: { organizationId },
				});
				if (max !== null && count >= max) return null;
				const secret = generateSecret();
				const webhook = await tx.webhook.create({
					data: { organizationId, url, events, secret },
				});
				return { ...webhook, secret };
			},
			{ isolationLevel: "Serializable" },
		),
	);
};

export const listWebhooks = (
	organizationId: string,
	opts: { take?: number; skip?: number } = {},
) => {
	const { take = 50, skip = 0 } = opts;
	return db.webhook.findMany({
		where: { organizationId },
		orderBy: [{ createdAt: "desc" }, { id: "asc" }],
		take,
		skip,
		omit: { secret: true },
	});
};

export const countWebhooks = (organizationId: string) =>
	db.webhook.count({ where: { organizationId } });

export const getWebhook = (id: string, organizationId: string) =>
	db.webhook.findFirst({
		where: { id, organizationId },
		omit: { secret: true },
	});

/** Delivery worker only: includes the signing secret. Never expose to API callers. */
export const getWebhookForDelivery = (id: string) =>
	db.webhook.findUnique({ where: { id } });

export type WebhookUpdateInput = {
	url?: string;
	events?: string[];
	isActive?: boolean;
};

export const updateWebhook = async (
	id: string,
	organizationId: string,
	data: WebhookUpdateInput,
) => {
	const owned = await db.webhook.findFirst({
		where: { id, organizationId },
	});
	if (!owned) return null;
	const webhook = await db.webhook.update({
		where: { id },
		data,
		omit: { secret: true },
	});
	// Before-values for the audit log.
	const previous = {
		url: owned.url,
		events: owned.events,
		isActive: owned.isActive,
	};
	return { webhook, previous };
};

export const deleteWebhook = async (id: string, organizationId: string) => {
	const owned = await db.webhook.findFirst({
		where: { id, organizationId },
	});
	if (!owned) return null;
	return db.webhook.delete({ where: { id }, omit: { secret: true } });
};

export type WebhookDeliveryInput = {
	webhookId: string;
	eventId: string;
	eventType: string;
	payload: JsonValue;
	status: string;
	responseCode?: number | null;
	responseBody?: string | null;
	attempt?: number;
	attemptedAt?: Date;
	nextRetryAt?: Date | null;
};

export const recordDelivery = (data: WebhookDeliveryInput) =>
	db.webhookDelivery.create({ data });

export type DeliveryStatusUpdate = {
	status: string;
	responseCode?: number | null;
	responseBody?: string | null;
	attempt?: number;
	attemptedAt?: Date;
	nextRetryAt?: Date | null;
};

export const updateDeliveryStatus = (id: string, data: DeliveryStatusUpdate) =>
	db.webhookDelivery.update({
		where: { id },
		data: {
			status: data.status,
			responseCode: data.responseCode,
			responseBody: data.responseBody,
			attempt: data.attempt,
			attemptedAt: data.attemptedAt ?? new Date(),
			nextRetryAt: data.nextRetryAt,
		},
	});

/** Never selects `responseBody`: it holds whatever the receiver answered and must not be echoed back. */
export const listDeliveries = (
	webhookId: string,
	opts: { take?: number; skip?: number; status?: string } = {},
) => {
	const { take = 50, skip = 0, status } = opts;
	return db.webhookDelivery.findMany({
		where: { webhookId, ...(status ? { status } : {}) },
		select: {
			id: true,
			eventId: true,
			eventType: true,
			status: true,
			responseCode: true,
			attempt: true,
			attemptedAt: true,
			nextRetryAt: true,
		},
		orderBy: [{ attemptedAt: "desc" }, { id: "asc" }],
		take,
		skip,
	});
};

export const countDeliveries = (
	webhookId: string,
	opts: { status?: string } = {},
) =>
	db.webhookDelivery.count({
		where: { webhookId, ...(opts.status ? { status: opts.status } : {}) },
	});

/**
 * Claims ready deliveries with `FOR UPDATE SKIP LOCKED`, so workers never claim the same row.
 * `attemptedAt` is refreshed at claim so `recoverStaleDeliveries` cannot recycle an in-flight row.
 */
export const claimPendingDeliveries = async (
	limit = 100,
): Promise<WebhookDelivery[]> => {
	const rows = await db.$queryRaw<WebhookDelivery[]>`
		WITH claimed AS (
			SELECT id FROM "app"."webhook_delivery"
			WHERE status IN ('pending', 'retrying')
				AND ("nextRetryAt" IS NULL OR "nextRetryAt" <= NOW())
				AND EXISTS (
					SELECT 1 FROM "app"."webhook"
					WHERE "webhook"."id" = "app"."webhook_delivery"."webhookId"
						AND "webhook"."isActive" = true
				)
			ORDER BY "nextRetryAt" ASC NULLS FIRST
			LIMIT ${limit}
			FOR UPDATE SKIP LOCKED
		)
		UPDATE "app"."webhook_delivery"
		SET status = 'processing', "attemptedAt" = NOW()
		WHERE id IN (SELECT id FROM claimed)
		RETURNING *
	`;
	return rows;
};

export type StaleRecoveryParams = {
	timeoutMs: number;
	/** Retry budget; the caller owns the policy. */
	maxRetries: number;
	/** Same formula as `calculateNextRetry` in @fuutu/webhooks. */
	retryBaseDelayMs: number;
	/** Same formula as `calculateNextRetry` in @fuutu/webhooks. */
	maxRetryDelayMs: number;
};

/**
 * Re-queues deliveries stuck in "processing" after a worker crash. A crash consumes retry budget
 * like a failure, so a deterministically crashing delivery cannot loop forever. The backoff mirrors
 * `calculateNextRetry` in SQL (per-row jitter); @fuutu/db must not depend on @fuutu/webhooks.
 */
export const recoverStaleDeliveries = async (
	params: StaleRecoveryParams,
): Promise<{ count: number }> => {
	const { timeoutMs, maxRetries, retryBaseDelayMs, maxRetryDelayMs } = params;
	const count = await db.$executeRaw`
		UPDATE "app"."webhook_delivery"
		SET
			"attempt" = "attempt" + 1,
			"status" = CASE
				WHEN "attempt" + 1 > ${maxRetries} THEN 'failed'
				ELSE 'retrying'
			END,
			"nextRetryAt" = CASE
				WHEN "attempt" + 1 > ${maxRetries} THEN NULL
				ELSE NOW() + LEAST(
					POWER(2, "attempt" + 1) * ${retryBaseDelayMs},
					${maxRetryDelayMs}
				) * (0.5 + random() * 0.5) * INTERVAL '1 millisecond'
			END,
			"responseBody" = CASE
				WHEN "attempt" + 1 > ${maxRetries}
					THEN 'stale processing recovery exhausted retry budget'
				ELSE "responseBody"
			END
		WHERE "status" = 'processing'
			AND "attemptedAt" < NOW() - ${timeoutMs} * INTERVAL '1 millisecond'
	`;
	return { count };
};

/** Active webhooks of an organization subscribed to an event type. */
export const listActiveWebhooksByOrg = (
	organizationId: string,
	eventType: string,
) =>
	db.webhook.findMany({
		where: {
			organizationId,
			isActive: true,
			events: { has: eventType },
		},
		select: { id: true },
	});
