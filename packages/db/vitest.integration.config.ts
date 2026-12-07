import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		globals: false,
		environment: "node",
		include: ["src/**/*.integration.test.ts"],
		// Real transactions: allow for lock waits and serialization retries.
		testTimeout: 30_000,
	},
});
