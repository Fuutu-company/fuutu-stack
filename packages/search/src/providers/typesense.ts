import type { SearchProvider } from "../types";

/** Not implemented: fails loudly on first call. */
export const typesenseProvider: SearchProvider = {
	id: "typesense",
	search: () =>
		Promise.reject(
			new Error("[search:typesense] not implemented — skeleton provider."),
		),
	index: () =>
		Promise.reject(
			new Error("[search:typesense] not implemented — skeleton provider."),
		),
};
