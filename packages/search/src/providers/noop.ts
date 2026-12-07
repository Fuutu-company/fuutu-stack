import type { SearchProvider } from "../types";

/** Empty results, for tests. */
export const noopProvider: SearchProvider = {
	id: "noop",
	search: () => Promise.resolve([]),
	index: () => Promise.resolve(),
};
