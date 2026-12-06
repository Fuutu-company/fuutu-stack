---
name: check-in-browser
description: Use after any change to pages, layouts, components, client hooks, providers, translations, routing, next.config.ts or proxy.ts — before calling UI work done.
metadata:
  fuutu-source: repo
  fuutu-category: workflow
---

# Check it in a real browser

Green tests do not prove the UI works: hydration errors, blank renders, missing translations and broken routes routinely pass CI. The browser is the final gate.

## The session browser

Every coding session has one visible browser the developer watches: `pnpm dev:session` (started automatically by the Claude Code `SessionStart` hook) runs DB, migrations and all three apps on this project's port slot (`pnpm ports`; slot 0 = SaaS :3000, Marketing :3001, Docs :4000) and opens the session tabs in the browser for this environment (`pnpm dev:session status` names it):

- **Orca** (picked automatically inside Orca): tabs of Orca's built-in browser in this worktree; drive them with the `orca` CLI (`orca tab list`, `orca snapshot`, `orca click`, `orca screenshot`, `orca console`; `orca --help`). The Playwright MCP runs its own headless browser there.
- **Chromium** (everywhere else): Playwright's Chromium with remote debugging on the slot's browser port; the Playwright MCP connects to it (`--cdp-endpoint`), so every browser action happens where the developer can see it.
- `FUUTU_BROWSER=orca|chromium|<app adapter>` overrides the choice; other IDE browsers plug in through `tooling/scripts/app-browsers.mjs`.

Opt out per shell with `FUUTU_DEV_SESSION=0`; a team pins its slot with `pnpm ports pin`.

- **Session tabs** (Marketing, Docs, SaaS signed in as `admin@fuutu.local`): only the main session navigates them, and they are never closed.
- **Your own tab:** open a new tab for your work and mark it with your role right after each full page load, so the developer knows who works where:
  `() => { const p = "[qa] "; const fix = () => { if (!document.title.startsWith(p)) document.title = p + document.title; }; fix(); new MutationObserver(fix).observe(document.head, { subtree: true, childList: true, characterData: true }); }`
  (run with `browser_evaluate`; use your role: `lead`, `builder`, `qa`, …). Close your tab when done — leave it open only when it shows a failure you report.
- **Another login** (member, signed-out user): a separate context (Chromium) or another Orca browser profile (`orca tab create --profile`), also role-prefixed. Never sign the session tabs out.
- The session browser is Playwright's Chrome for Testing (started with `--disable-infobars`); set `FUUTU_SESSION_BROWSER` to another Chromium-based binary to use that instead.
- **Never stop** the apps or the browser at the end — the developer reviews afterwards (see *Hand over for review*); they stop only in `close-work`.
- **Start apps only with `pnpm dev:session`** — it detaches them, so they outlive your terminal and your agent. Never a foreground or `&`-backgrounded `pnpm dev` (or `dev:saas` …) from your shell: it dies when your terminal closes.
- **Stale servers restart:** `pnpm dev:session` restarts the apps when the machine slept since they started — a dev server that ran across a sleep makes every 404 and redirect route log "Failed to execute 'measure' on 'Performance': … cannot have a negative time stamp". `pnpm dev:session review` also resets them when the checkout moved on since they started (a merge or pull: old `packages/*` code). Still seeing that error or old behaviour: `pnpm dev:session reset`.
- E2E suites (`pnpm test:e2e:*`) stay headless and separate from the session browser.
- **Never take focus** — the developer may be in another app: browsers start in the background (macOS) and tabs open unselected; never bring a page or window to the front. Your own checks run headless or in a background tab. `FUUTU_BROWSER_FOREGROUND=1` restores windows that take focus.

## Steps

1. **List affected routes** from the diff — both apps if both changed, every locale in `i18nConfig.locales` (`packages/i18n/config.ts`; marketing URLs are locale-prefixed), signed-in and signed-out states, and mobile width for layout changes.
2. **Make sure the session runs:** `pnpm dev:session status`; if something is down, `pnpm dev:session` (reuses what is up).
3. **Visit each route in your own tab** of the session browser. Confirm the expected content renders — not just that the page loads.
4. **Read the console**: zero errors **and** zero warnings. Each one gets a root-cause fix (`debug-root-cause`) — never filter or silence it.
5. **Exercise the change**: click the new button, submit the form, switch locale, resize.
6. **Screenshot** visual changes and look at them.

## Report

Per route: URL, state (locale, signed in), result, console status. Example: `/de/pricing (signed out) — renders, console clean`.

## Hand over for review

Every task — feature, fix, prototype, fix round — ends with the apps running and a review set the developer clicks through before accepting:

1. Write `.fuutu/review.json`: one numbered tab per reviewable item, with what to check.
   `{ "title": "Audit log", "windows": [{ "persona": "admin", "tabs": [{ "id": "1", "label": "Admin audit log", "url": "/admin/audit-logs", "check": "Filter by actor narrows the list." }] }, { "persona": "guest", "tabs": [ … ] }] }`
   Personas: `admin`, `member`, `guest` (signed out) or `{ "email": "…" }` — cover every role the change behaves differently for. Per tab: `app` (`marketing`, `docs`, `mailPreview`; default SaaS), `viewport: "mobile"`, `click: { role, name }`. `lang: "de"` writes German.
2. `pnpm dev:session review .fuutu/review.json` — every tab signed in as its persona and titled `[1 Admin audit log] …`, plus the checklist `.fuutu/session/review.md` (one tickable item per tab with a note line) and the check table on stdout. Re-running replaces the set; stale apps are reset first.
   - **Orca** (default inside Orca): left = the agent chat, the checklist and the three session tabs; right = one split pane with all review tabs, each persona in its own isolated browser profile ("Review · Member"); the worktree moves to "In review" on the board. `--close` removes the review tabs and the pane, the session tabs stay.
   - **Chromium** (fallback outside Orca): one browser window per persona — on macOS its own Dock app ("Review · Audit log · Member"); `FUUTU_BROWSER_APP=0` for plain windows.
3. Tell the user it is ready and put the table in your final report. `pnpm dev:session review --read` returns what they ticked and noted (`[{ id, done, note }]`) — work through every unticked item with a note. Apps and the review stay open until the developer accepts — `close-work` closes them (`pnpm dev:session review --close`).

## No browser tool available?

Say so plainly, list the routes and what to check, and ask the user to verify. Never report UI work as verified without having seen it.

Pixel baselines are separate: `apps/*/tests/visual.spec.ts` (`pnpm test:visual:update` after intended visual changes).
