/** No env imports, so providers stay constructible in tests. */

/** Used when neither the caller nor `aiConfig.maxOutputTokens` sets one. */
export const DEFAULT_MAX_OUTPUT_TOKENS = 1024;

/** Characters across all messages on user-facing AI routes. */
export const DEFAULT_MAX_PROMPT_CHARS = 32_000;
