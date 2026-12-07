import type { PublicPathEntry } from "@fuutu/utils/public-path";

/**
 * App-owned public route prefixes (no session cookie required), appended to
 * the kit list in `proxy.ts`. The route must authenticate itself or be public
 * by design; every entry needs a `// reason:` comment (arch guard).
 *
 * ```ts
 * export const APP_PUBLIC_PREFIXES: readonly PublicPathEntry[] = [
 *   // reason: partner webhook — HMAC signature verified in the handler
 *   "/api/partner-hooks",
 *   // reason: public status page (exact path; strings match as prefixes)
 *   { exact: "/status" },
 * ];
 * ```
 */
export const APP_PUBLIC_PREFIXES: readonly PublicPathEntry[] = [];
