import { defineConfig } from "vitest/config";

/**
 * Real-database tests (`*.integration.test.ts`): Better Auth against the
 * slot database — `pnpm -F @fuutu/auth test:integration`.
 */
export default defineConfig({
	test: {
		globals: true,
		environment: "node",
		include: ["src/**/*.integration.test.ts"],
		testTimeout: 30_000,
		hookTimeout: 30_000,
	},
});
