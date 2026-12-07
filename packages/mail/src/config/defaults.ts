import type { ProviderName } from "../types";

// `emailConfig`, not `mailConfig`: public API since v1.0.0.
export const emailConfig = {
	/** Used when `EMAIL_PROVIDER` is unset. Without its key it downgrades to console in dev/test. */
	provider: "plunk" as ProviderName,
	from: "Fuutu <noreply@fuutustack.com>",
} as const;

export type EmailConfig = typeof emailConfig;
