import { createLogger } from "@fuutu/logs";
import { MANUAL_PROVIDER_ID, paymentsConfig } from "./config";
import { creemPaymentProvider } from "./providers/creem";
import { polarPaymentProvider } from "./providers/polar";
import { noopPaymentProvider } from "./providers/skeletons";
import { stripePaymentProvider } from "./providers/stripe";
import { type PaymentProvider, WebhookConfigError } from "./types";

const log = createLogger({ scope: "payments:resolve" });

/** The active provider. Separate from `types.ts` so importing types pulls no provider SDK. */
export function resolvePaymentProvider(): PaymentProvider {
	switch (paymentsConfig.provider) {
		case "polar":
			return polarPaymentProvider;
		case "stripe":
			return stripePaymentProvider;
		case "creem":
			return creemPaymentProvider;
		case "custom":
			if (!paymentsConfig.customProvider) {
				log.error(
					'provider is "custom" but no customProvider implementation is set in paymentsConfig.customProvider',
				);
				throw new WebhookConfigError(
					'[payments] provider is "custom" but paymentsConfig.customProvider is not set. Pass your PaymentProvider implementation.',
				);
			}
			if (paymentsConfig.customProvider.id === MANUAL_PROVIDER_ID) {
				throw new WebhookConfigError(
					`[payments] the custom provider may not use the reserved id "${MANUAL_PROVIDER_ID}" (admin-assigned plans)`,
				);
			}
			return paymentsConfig.customProvider;
		case "noop":
			return noopPaymentProvider;
		default: {
			// A stale runtime override (e.g. a removed provider id): fail loud, don't silently disable payments.
			log.error(
				`unknown provider "${String(paymentsConfig.provider)}" — implement it via paymentsConfig.customProvider`,
			);
			throw new WebhookConfigError(
				`[payments] unknown provider "${String(paymentsConfig.provider)}" — implement it via paymentsConfig.customProvider`,
			);
		}
	}
}

/**
 * The provider that owns a stored record (after a switch, not the active one).
 * `null` when this install can't serve it: skip the call, never send a foreign id.
 */
export function resolvePaymentProviderById(
	providerId: string,
): PaymentProvider | null {
	switch (providerId) {
		// Admin-assigned plans have no provider.
		case MANUAL_PROVIDER_ID:
			return null;
		case polarPaymentProvider.id:
			return polarPaymentProvider;
		case stripePaymentProvider.id:
			return stripePaymentProvider;
		case creemPaymentProvider.id:
			return creemPaymentProvider;
		default:
			return paymentsConfig.customProvider?.id === providerId
				? paymentsConfig.customProvider
				: null;
	}
}
