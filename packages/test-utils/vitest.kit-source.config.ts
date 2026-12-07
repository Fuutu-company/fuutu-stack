import { defineConfig } from "vitest/config";

/** Guards on the kit's own demo source: kit repository CI only, never `pnpm test`. */
export default defineConfig({
	test: {
		globals: false,
		environment: "node",
		include: ["src/arch/kit-source/**/*.test.ts"],
		passWithNoTests: false,
	},
});
