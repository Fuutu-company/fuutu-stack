import { randomUUID } from "node:crypto";
import {
	type JsonValue,
	listActiveWebhooksByOrg,
	listOrganizationsForUser,
	recordDelivery,
} from "@fuutu/db";
import { createLogger } from "@fuutu/logs";
import { z } from "zod";
import { webhooksConfig } from "./config";
import { isWebhooksEnabled } from "./enabled";
import { WEBHOOK_EVENTS, type WebhookEventType } from "./events";

const log = createLogger({ scope: "webhooks:dispatch" });

/**
 * BigInt or circular values would crash the Prisma Json write; the size cap is
 * measured in UTF-8 bytes.
 */
function isSerializablePayload(value: unknown): boolean {
	try {
		const serialized = JSON.stringify(value);
		return (
			typeof serialized === "string" &&
			Buffer.byteLength(serialized, "utf8") <= webhooksConfig.maxPayloadBytes
		);
	} catch {
		return false;
	}
}

const dispatchEventInput = z
	.object({
		event: z.enum(WEBHOOK_EVENTS),
		payload: z.record(z.string(), z.unknown()).refine(isSerializablePayload, {
			message: `payload must be JSON-serializable and within ${webhooksConfig.maxPayloadBytes} bytes when serialized`,
		}),
		organizationId: z.string().min(1).optional(),
		userId: z.string().min(1).optional(),
	})
	.refine((v) => v.organizationId !== undefined || v.userId !== undefined, {
		message: "organizationId or userId is required",
	});

export type DispatchEventInput = {
	event: WebhookEventType;
	organizationId?: string;
	userId?: string;
	payload: Record<string, unknown>;
};

/**
 * Enqueue a pending delivery for every active webhook subscribed to the event.
 * Pass `organizationId` for org events, `userId` for `user.*` events (their
 * organizations are resolved). Docs: webhooks
 */
export async function dispatchEvent(
	rawInput: DispatchEventInput,
): Promise<{ enqueued: number }> {
	const input = dispatchEventInput.parse(rawInput);
	if (!isWebhooksEnabled()) return { enqueued: 0 };

	const organizationIds = input.organizationId
		? [input.organizationId]
		: (await listOrganizationsForUser(input.userId ?? "")).map((org) => org.id);

	const eventId = randomUUID();
	let enqueued = 0;

	for (const organizationId of organizationIds) {
		const webhooks = await listActiveWebhooksByOrg(organizationId, input.event);
		const results = await Promise.allSettled(
			webhooks.map((webhook) =>
				recordDelivery({
					webhookId: webhook.id,
					eventId,
					eventType: input.event,
					payload: input.payload as JsonValue,
					status: "pending",
				}),
			),
		);

		for (const [index, result] of results.entries()) {
			if (result.status === "fulfilled") {
				enqueued++;
				continue;
			}
			const webhook = webhooks[index];
			log.error("failed to record webhook delivery", {
				eventId,
				webhookId: webhook?.id,
				eventType: input.event,
				err: result.reason,
			});
		}
	}

	log.info("dispatched event to webhooks", {
		eventType: input.event,
		eventId,
		enqueued,
		organizationId: input.organizationId,
		userId: input.userId,
	});

	return { enqueued };
}
