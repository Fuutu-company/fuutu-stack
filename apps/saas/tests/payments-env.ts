import { join } from "node:path";
import { paymentsConfig } from "@fuutu/payments/config";
import { readDotEnv } from "../../../tooling/ports/index.mjs";

/**
 * Whether the E2E server's payment provider has credentials — the same
 * check as the billing pages (`PROVIDER_CREDENTIALS_CONFIGURED`), which load
 * the provider subscription (and show its portal) only then. The server
 * gets the runner's env over the root `.env` (`dotenv -c`, no override);
 * CI sets no provider keys, a local `.env` usually has test keys.
 */
export function paymentProviderConfigured(): boolean {
	const env: Record<string, string | undefined> = {
		...readDotEnv(join(__dirname, "../../..")),
		...process.env,
	};
	const provider = env.PAYMENTS_PROVIDER || paymentsConfig.provider;
	switch (provider) {
		case "creem":
			return Boolean(env.CREEM_API_KEY);
		case "stripe":
			return Boolean(env.STRIPE_SECRET_KEY);
		case "polar":
			return Boolean(env.POLAR_ACCESS_TOKEN);
		case "custom":
			return true;
		default:
			return false;
	}
}
