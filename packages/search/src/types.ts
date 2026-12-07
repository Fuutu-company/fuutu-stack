/** Provider-agnostic full-text search interface. Docs: reference/packages/search */

export type SearchProviderId =
	| "postgres"
	| "meilisearch"
	| "typesense"
	| "noop";

export interface SearchQuery {
	text: string;
	collection?: string;
	limit?: number;
	offset?: number;
	/**
	 * Tenant scope. Derive it from the authenticated context: providers check
	 * presence, not correctness, so a foreign id returns that tenant's rows.
	 */
	userId?: string;
	/** `userId` wins for audit logs when both are set. */
	organizationId?: string;
	/** Provider-specific; unknown keys are ignored. */
	filters?: Record<string, unknown>;
}

export interface SearchResult {
	id: string;
	collection: string;
	title: string;
	snippet: string;
	score: number;
}

export interface SearchDocument {
	id: string;
	title: string;
	content: string;
	collection: string;
	/** Stamped at index time; shared-index providers must filter on it. */
	userId?: string;
	organizationId?: string;
}

export interface SearchProvider {
	readonly id: string;
	search(query: SearchQuery): Promise<SearchResult[]>;
	/** No-op for postgres; required for external engines. */
	index(collection: string, documents: SearchDocument[]): Promise<void>;
}

export interface SearchConfig {
	provider: SearchProviderId;
	defaultLimit: number;
	maxLimit?: number;
	/** Bounds the per-collection fetch window (`offset + limit`). */
	maxOffset?: number;
}
