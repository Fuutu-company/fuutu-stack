import type { EmailProvider } from "../types";

/** Skeleton: implement Postmark's `/email` endpoint and add `POSTMARK_SERVER_TOKEN` to `@fuutu/env/saas`. */
export const postmarkProvider: EmailProvider = {
	name: "postmark",
	async send() {
		throw new Error(
			"[mail:postmark] provider skeleton — implement against https://postmarkapp.com/developer/api/email-api before selecting.",
		);
	},
};
