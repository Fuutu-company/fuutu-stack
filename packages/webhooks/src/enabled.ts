import { config } from "@fuutu/config";

/** `config.features.webhooks`, read at call time so flag flips apply immediately. */
export function isWebhooksEnabled(): boolean {
	return config.features.webhooks;
}
