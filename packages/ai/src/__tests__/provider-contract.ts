import { expectNonEmptyString } from "@fuutu/test-utils";
import { describe, expect, it } from "vitest";
import type { AIProvider } from "../types";

export interface AIProviderContractOptions {
	readonly behavior: "resolves" | "throws";
	/** Expected substring of the skeleton error. */
	readonly throwsContains?: string;
}

const sampleMessages = [
	{ role: "user" as const, content: "Hello, what is Fuutu Stack?" },
];

/** Contract every AIProvider must satisfy; one test file per provider. */
export function testAIProviderContract(
	name: string,
	createProvider: () => AIProvider,
	options: AIProviderContractOptions,
): void {
	describe(`AIProvider contract — ${name}`, () => {
		it("exposes a non-empty id", () => {
			const provider = createProvider();
			expectNonEmptyString(provider.id);
		});

		if (options.behavior === "resolves") {
			it("chat() accepts messages and returns an AIChatResponse", async () => {
				const provider = createProvider();
				const response = await provider.chat(sampleMessages);
				expect(typeof response.content).toBe("string");
				expect(response.role).toBe("assistant");
			});

			it("stream() returns a ReadableStream", async () => {
				const provider = createProvider();
				const stream = await provider.stream(sampleMessages);
				expect(stream).toBeInstanceOf(ReadableStream);
			});
		} else {
			it("chat() throws", async () => {
				const provider = createProvider();
				await expect(
					(async () => provider.chat(sampleMessages))(),
				).rejects.toThrow(options.throwsContains ?? "not implemented");
			});

			it("stream() throws", async () => {
				const provider = createProvider();
				await expect(
					(async () => provider.stream(sampleMessages))(),
				).rejects.toThrow(options.throwsContains ?? "not implemented");
			});
		}
	});
}
