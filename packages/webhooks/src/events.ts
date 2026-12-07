// Client-safe: no server imports, so UI can import `@fuutu/webhooks/events`.
export const WEBHOOK_EVENTS = [
	"subscription.created",
	"subscription.updated",
	"subscription.canceled",
	"invoice.paid",
	"user.created",
	"user.updated",
	"organization.created",
	"organization.updated",
	"member.invited",
	"member.removed",
] as const;

export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number];
