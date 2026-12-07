import { defineConfig } from "vitest/config";

// Real-database tests (`*.integration.test.ts`).
export default defineConfig({
	test: {
		globals: true,
		environment: "node",
		include: ["src/**/*.integration.test.ts"],
		testTimeout: 30_000,
		hookTimeout: 30_000,
	},
});
