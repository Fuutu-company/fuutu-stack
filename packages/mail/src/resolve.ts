import { env } from "@fuutu/env/saas";
import { createLogger } from "@fuutu/logs";
import { emailConfig } from "./config/defaults";
import { consoleProvider } from "./providers/console";
import { mailgunProvider } from "./providers/mailgun";
import { nodemailerProvider } from "./providers/nodemailer";
import { noopProvider } from "./providers/noop";
import { plunkProvider } from "./providers/plunk";
import { postmarkProvider } from "./providers/postmark";
import { resendProvider } from "./providers/resend";
import type { EmailProvider, ProviderName } from "./types";

const log = createLogger({ scope: "mail:config" });

/**
 * `EMAIL_PROVIDER` → `emailConfig.provider` → "console". A real provider
 * without its key downgrades to console only in dev/test (see `allowsConsoleFallback`).
 */
export function resolveProvider(): EmailProvider {
	const configured: ProviderName = env.EMAIL_PROVIDER ?? emailConfig.provider;

	switch (configured) {
		case "console":
			return consoleProvider;
		case "noop":
			return noopProvider;
		case "plunk":
			if (!env.PLUNK_API_KEY) {
				if (!allowsConsoleFallback()) {
					throw new Error("[mail:plunk] PLUNK_API_KEY is not set");
				}
				log.warn(
					"EMAIL_PROVIDER=plunk but PLUNK_API_KEY is not set — falling back to console provider.",
					{ provider: "plunk" },
				);
				return consoleProvider;
			}
			return plunkProvider;
		case "resend":
			if (!env.RESEND_API_KEY) {
				if (!allowsConsoleFallback()) {
					throw new Error("[mail:resend] RESEND_API_KEY is not set");
				}
				log.warn(
					"EMAIL_PROVIDER=resend but RESEND_API_KEY is not set — falling back to console provider.",
					{ provider: "resend" },
				);
				return consoleProvider;
			}
			return resendProvider;
		case "postmark":
			// Skeletons fail loudly at send time; a console downgrade would route auth mail to stdout in prod.
			return postmarkProvider;
		case "mailgun":
			return mailgunProvider;
		case "nodemailer":
			return nodemailerProvider;
		default:
			log.warn("unknown provider, falling back to console.", {
				provider: configured,
			});
			return consoleProvider;
	}
}

/**
 * Fail closed: console logs full bodies incl. token URLs. NODE_ENV defaults to
 * "development", so key on dev/test, never on `!== "production"`.
 */
function allowsConsoleFallback(): boolean {
	return env.NODE_ENV === "development" || env.NODE_ENV === "test";
}

/** `EMAIL_FROM` overrides `emailConfig.from`. */
export function resolveFromAddress(): string {
	return env.EMAIL_FROM ?? emailConfig.from;
}
