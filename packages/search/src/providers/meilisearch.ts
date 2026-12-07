import type { SearchProvider } from "../types";

/** Not implemented: fails loudly on first call. */
export const meilisearchProvider: SearchProvider = {
	id: "meilisearch",
	search: () =>
		Promise.reject(
			new Error("[search:meilisearch] not implemented — skeleton provider."),
		),
	index: () =>
		Promise.reject(
			new Error("[search:meilisearch] not implemented — skeleton provider."),
		),
};
