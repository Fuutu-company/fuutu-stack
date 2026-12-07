/**
 * Shared payments webhook entry (`/api/webhooks/payments`), mounted before auth:
 * the provider verifies and parses, `processWebhookEvents` writes the DB.
 */

import { createLogger } from "@fuutu/logs";
import { isPaymentsEnabled, paymentsConfig } from "./config";
import { resolvePaymentProvider } from "./resolve";
import { processWebhookEvents } from "./sync";
import {
	type PaymentProvider,
	PaymentsDisabledError,
	type PaymentsWebhookHandler,
	type ProviderEvent,
	WebhookConfigError,
	WebhookSignatureError,
} from "./types";

const log = createLogger({ scope: "payments:webhook" });

/** Mount at your webhook endpoint. */
export const handlePaymentsWebhook: PaymentsWebhookHandler = async (
	request: Request,
): Promise<Response> => {
	if (!isPaymentsEnabled()) {
		return new Response("payments disabled", { status: 501 });
	}

	// Inside the try so a misconfigured provider maps to a status instead of an unhandled 500.
	let providerId: string = paymentsConfig.provider;
	let provider: PaymentProvider;
	let events: ProviderEvent[];
	try {
		provider = resolvePaymentProvider();
		providerId = provider.id;
		events = await provider.parseWebhook(request);
	} catch (err) {
		// By error type, never message text: signature → 401, config → 500 (retry),
		// disabled → 501, else 400.
		const status =
			err instanceof WebhookSignatureError
				? 401
				: err instanceof WebhookConfigError
					? 500
					: err instanceof PaymentsDisabledError
						? 501
						: 400;
		log.warn("webhook parse failed", {
			provider: providerId,
			status,
			err: err instanceof Error ? err.message : String(err),
		});
		// Generic body — the raw provider error may leak internals.
		const body =
			status === 401
				? "invalid signature"
				: status === 500
					? "webhook misconfigured"
					: status === 501
						? "payments disabled"
						: "malformed payload";
		return new Response(body, { status });
	}

	if (events.length === 0) {
		return new Response(null, { status: 200 });
	}

	try {
		await processWebhookEvents(provider.id, events);
	} catch (err) {
		log.error("webhook sync failed", {
			provider: provider.id,
			err: String(err),
		});
		// 500 so the provider retries — we may have partially processed.
		return new Response("internal error", { status: 500 });
	}

	return new Response(null, { status: 200 });
};
