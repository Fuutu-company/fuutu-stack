import {
	claimPendingDeliveries,
	getWebhookForDelivery,
	recoverStaleDeliveries,
	updateDeliveryStatus,
} from "@fuutu/db";
import { createLogger } from "@fuutu/logs";
import { webhooksConfig } from "./config";
import { deliverWebhook } from "./deliver";
import { calculateNextRetry } from "./retry";

const log = createLogger({ scope: "webhooks:process" });

/**
 * Recover stuck deliveries, atomically claim pending ones (safe across
 * instances), deliver serially and schedule retries with backoff. Serial on
 * purpose (predictable receiver load); the claim already supports batching.
 */
export async function processPendingDeliveries(): Promise<{
	processed: number;
	succeeded: number;
	failed: number;
}> {
	// A crashed attempt consumes retry budget; @fuutu/db can't import this config.
	await recoverStaleDeliveries({
		timeoutMs: webhooksConfig.staleProcessingTimeoutMs,
		maxRetries: webhooksConfig.maxRetries,
		retryBaseDelayMs: webhooksConfig.retryBaseDelayMs,
		maxRetryDelayMs: webhooksConfig.maxRetryDelayMs,
	});
	const deliveries = await claimPendingDeliveries(100);

	let succeeded = 0;
	let failed = 0;

	for (const delivery of deliveries) {
		try {
			const webhook = await getWebhookForDelivery(delivery.webhookId);
			if (!webhook?.isActive) {
				log.warn("skipping delivery — webhook inactive or missing", {
					webhookId: delivery.webhookId,
				});
				failed++;
				// Terminal: left in "processing", recovery would retry it forever.
				await updateDeliveryStatus(delivery.id, {
					status: "failed",
					responseBody: "webhook inactive or deleted",
					attempt: delivery.attempt,
					nextRetryAt: null,
				});
				continue;
			}

			const payload = delivery.payload;
			if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
				log.warn("invalid payload, skipping", {
					deliveryId: delivery.id,
				});
				failed++;
				await updateDeliveryStatus(delivery.id, {
					status: "failed",
					responseBody: "invalid delivery payload",
					attempt: delivery.attempt,
					nextRetryAt: null,
				});
				continue;
			}

			const event = {
				id: delivery.eventId,
				type: delivery.eventType,
				payload: payload as Record<string, unknown>,
			};

			const result = await deliverWebhook(webhook, event);

			if (result.success) {
				succeeded++;
				await updateDeliveryStatus(delivery.id, {
					status: "success",
					responseCode: result.responseCode,
					responseBody: result.responseBody,
					attempt: delivery.attempt,
					nextRetryAt: null,
				});
			} else {
				failed++;
				const attempt = delivery.attempt + 1;
				const shouldRetry = attempt <= webhooksConfig.maxRetries;
				await updateDeliveryStatus(delivery.id, {
					status: shouldRetry ? "retrying" : "failed",
					responseCode: result.responseCode,
					// The transport error keeps DNS/timeout failures visible on the row.
					responseBody: result.responseBody ?? result.error,
					attempt,
					nextRetryAt: shouldRetry ? calculateNextRetry(attempt) : null,
				});
			}
		} catch (err) {
			failed++;
			log.error("delivery processing error", {
				deliveryId: delivery.id,
				err: err instanceof Error ? err.message : String(err),
			});
		}
	}

	return { processed: deliveries.length, succeeded, failed };
}
