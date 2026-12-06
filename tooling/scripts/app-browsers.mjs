/**
 * App-owned — the kit never changes this file's content after release; fill it for your app.
 *
 * Extra browsers for `pnpm dev:session` and its review handover, e.g. your
 * IDE's built-in browser. Built in: `orca` (Orca's browser, picked inside
 * Orca) and `chromium` (Playwright's Chromium, everywhere else). Adapters here
 * are checked first: `FUUTU_BROWSER=<name>` picks one, `auto` takes the first
 * whose `detect(env)` is true. Contract: `BrowserAdapter` in
 * tooling/scripts/dev-session-review-lib.d.mts; tooling/scripts/dev-session-orca.mjs
 * is a complete example.
 *
 *   export const appBrowsers = [{
 *     name: "my-ide",
 *     describe: () => "My IDE browser",
 *     detect: (env) => Boolean(env.MY_IDE_SESSION),
 *     ensureSession: (ctx) => {},        // open ctx.apps, sign SaaS in as ctx.login
 *     openReview: (review, ctx) => {},   // one tab per review.windows[].tabs[]
 *     closeReview: (ctx) => false,       // close them; false = nothing open
 *   }];
 */

/** @type {import("./dev-session-review-lib.d.mts").BrowserAdapter[]} */
export const appBrowsers = [];
