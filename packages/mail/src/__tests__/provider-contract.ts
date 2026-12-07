import { createMock, expectNonEmptyString } from "@fuutu/test-utils";
import { describe, expect, it } from "vitest";
import type { EmailMessage, EmailProvider } from "../types";

export interface EmailProviderContractOptions {
	readonly sendBehavior: "resolves" | "throws";
	/** Expected substring of the skeleton error. */
	readonly throwsContains?: string;
}

/** Contract every EmailProvider must satisfy; one test file per provider. */
export function testEmailProviderContract(
	name: string,
	createProvider: () => EmailProvider,
	options: EmailProviderContractOptions,
): void {
	describe(`EmailProvider contract — ${name}`, () => {
		const message = createMock<EmailMessage>({
			from: "noreply@fuutu.test",
			to: "user@fuutu.test",
			subject: "Contract test",
			html: "<p>Contract test</p>",
			text: "Contract test",
		});

		it("exposes a non-empty name", () => {
			const provider = createProvider();
			expectNonEmptyString(provider.name);
		});

		if (options.sendBehavior === "resolves") {
			it("send() resolves for a valid EmailMessage", async () => {
				const provider = createProvider();
				await expect(provider.send(message)).resolves.toBeUndefined();
			});
		} else {
			it("send() throws for a valid EmailMessage", async () => {
				const provider = createProvider();
				await expect(provider.send(message)).rejects.toThrow(
					options.throwsContains ?? "not implemented",
				);
			});
		}
	});
}
