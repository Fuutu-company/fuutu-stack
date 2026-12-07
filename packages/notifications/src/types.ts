// Provider-agnostic notification dispatch; channels come from `notificationsConfig.channels`.

export type NotificationChannel = "in-app" | "email" | "noop";

export type NotificationType =
	| "billing"
	| "org"
	| "auth"
	| "system"
	| "webhook"
	| (string & {});

/** Payloads are persisted to a JSON column. */
export type JsonValue =
	| string
	| number
	| boolean
	| null
	| JsonValue[]
	| { [key: string]: JsonValue };

/**
 * Persisted and sent to every channel: no secrets or unnecessary PII. `email`
 * overrides the recipient — only trusted server code may set it, never raw user input.
 */
export type NotificationData = Record<string, JsonValue>;

export interface NotificationProvider {
	readonly id: string;
	/**
	 * Dispatch to all configured channels. Not atomic: throws `AggregateError` after
	 * other channels may have delivered. `options.id` becomes the in-app row id, so a
	 * retry with the same id is a unique-constraint violation (dedup).
	 */
	notify(
		userId: string,
		type: NotificationType,
		title: string,
		body: string,
		data?: NotificationData,
		options?: NotificationOptions,
	): Promise<void>;
}

export interface NotificationChannelHandler {
	readonly channel: NotificationChannel;
	send(
		userId: string,
		type: NotificationType,
		title: string,
		body: string,
		data?: NotificationData,
		options?: NotificationOptions,
	): Promise<void>;
}

export interface NotificationOptions {
	id?: string;
	/** Intersected with the configured channels (e.g. `["in-app"]` never emails). */
	channels?: readonly NotificationChannel[];
}
