import { env } from "@fuutu/env/saas";
import { createLogger } from "@fuutu/logs";
import type { EmailProvider } from "../types";

// SDK-free on purpose: one POST to `/v1/send` keeps the package light and edge-friendly.
const PLUNK_ENDPOINT = "https://next-api.useplunk.com/v1/send";

const log = createLogger({ scope: "mail:plunk" });

/** Plunk takes a bare address or `{ name, email }`, not `Name <address>`. */
function plunkSender(from: string): string | { name: string; email: string } {
	const match = /^\s*(.*?)\s*<([^<>]+)>\s*$/.exec(from);
	if (!match) return from;
	const name = (match[1] ?? "").replace(/^"(.*)"$/, "$1").trim();
	const email = (match[2] ?? "").trim();
	return name ? { name, email } : email;
}

export const plunkProvider: EmailProvider = {
	name: "plunk",
	async send(message) {
		const apiKey = env.PLUNK_API_KEY;
		if (!apiKey) {
			throw new Error(
				"[mail:plunk] PLUNK_API_KEY is not set. Refusing to send to prevent silent drops.",
			);
		}

		// Plunk derives the plain-text part from `body`.
		const body = {
			to: message.to,
			subject: message.subject,
			body: message.html,
			from: plunkSender(message.from),
			reply: message.replyTo,
		};

		const res = await fetch(PLUNK_ENDPOINT, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${apiKey}`,
			},
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(10_000),
		});

		if (!res.ok) {
			const text = await res.text().catch(() => "");
			log.error("plunk send failed", {
				status: res.status,
				to: message.to,
				body: text.slice(0, 500),
			});
			throw new Error(
				`[mail:plunk] send failed with status ${res.status}: ${text.slice(0, 200)}`,
			);
		}
	},
};
