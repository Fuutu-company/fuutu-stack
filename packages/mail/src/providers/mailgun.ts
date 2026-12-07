import type { EmailProvider } from "../types";

/** Skeleton: implement the Messages API (HTTP Basic `api:<MAILGUN_API_KEY>`). */
export const mailgunProvider: EmailProvider = {
	name: "mailgun",
	async send() {
		throw new Error(
			"[mail:mailgun] provider skeleton — implement before selecting EMAIL_PROVIDER=mailgun.",
		);
	},
};
