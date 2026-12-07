import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		globals: false,
		environment: "node",
		include: ["src/**/*.test.ts"],
		// Guards import app modules and scan the repo: slow when `pnpm test` runs every package at once.
		testTimeout: 30_000,
		hookTimeout: 30_000,
		// Kit-source guards run via `pnpm test:kit-source`, in kit CI only.
		exclude: ["src/arch/kit-source/**"],
		passWithNoTests: true,
	},
});
