import type { EmailProvider } from "../types";

export const noopProvider: EmailProvider = {
	name: "noop",
	async send() {
		// intentionally empty
	},
};
