---
name: propose-to-fuutu
description: Use when the user wants to request a kit feature, report a kit bug, ask the Fuutu team a question or contribute a change back to Fuutu Stack — or when a gap you hit looks like it belongs in the kit rather than in this app.
metadata:
  fuutu-source: repo
  fuutu-category: workflow
---

# Propose to Fuutu

The **Fuutu Community Hub** (`https://app.fuutustack.com/community`) is where feature requests, bug reports and questions about the kit go. You prepare a draft; the human publishes it. GitHub issues are only the fallback when the Fuutu MCP is not connected.

## 1 · Search first

Call `board_search` (Fuutu MCP) with the problem in a few words.

- A matching topic → show it, offer `board_vote` (ask first) and, if the user has a new use case, `board_comment`.
- A newer kit release that solves it (`board_search` lists them) → suggest updating the kit instead.
- Nothing fits → continue.

## 2 · Scope check (local, before every proposal)

Decide where the change belongs. Read the code, not your memory: `AGENTS.md` §7 (extension points), the owning package, `docs_search`. Take the **first** rung that fits:

| Verdict | When |
|---|---|
| `app-only` | Only this product needs it, or an existing extension point (`app-*.ts(x)`, `server-init.ts`, `custom-routes.ts`, config objects, providers) already allows it. **Stop:** build it in the app; do not propose. |
| `skill-docs` | The kit can do it, but it was hard to find or to get right — better docs or a skill solves it. |
| `extension-point` | Apps need a hook the kit does not offer yet; the feature itself stays in each app. |
| `optional-module` | Many but not all SaaS products need it, it can be switched off. |
| `kit-core` | Every SaaS on the kit needs it. |

Bugs skip the ladder only if they reproduce on a **fresh kit checkout** (`kit-core`). If they only appear with app changes, debug the app first (`debug-root-cause`).

Write down for `scopeCheck`: `verdict`, 1–6 `reasons`, up to 5 `everySaasExamples` (kinds of products that need it — not the user's customers), `existingCoverage` (what the kit already offers) and `smallestChange` (the minimal kit change).

## 3 · Draft — generic, never private

Rewrite the request in kit terms. Never include the app's code, product name, customer data, real names, emails, URLs of private systems, secrets or `.env` values. Show the user the exact text, the fields **and the full `scopeCheck`** (every reason, example, `existingCoverage` and `smallestChange`) before you call `board_propose` — verdict, reasons and examples are published with the topic.

**Security vulnerabilities never go to the hub** (it is public): stop and point the user to `SECURITY.md` for private reporting.

`board_propose` with `category` (`feature` · `bug` · `question` · `other`), `title`, `body`, `fields` (bug: `steps`, `expected`, `actual`, `kitVersion`; feature: `solution`, `useCases`; question: `tried`) and `scopeCheck`. It returns a `confirmUrl`.

## 4 · Human confirms

Give the user the `confirmUrl`. Nothing is public until they open it signed in, check it and publish. Drafts expire after 24 hours. Do not retry or publish on their behalf. Writing tools need an API key with the `mcp` scope in `FUUTU_MCP_API_KEY` (any plan, Free included).

## 5 · Contributing code

Only after the topic is *In progress* and the team agreed on the approach: branch from `develop`, follow `AGENTS.md` and `CONTRIBUTING.md`, and put the topic link on the `Hub topic:` line of the PR template. The **human** signs off every commit (`git commit -s`, DCO) — the sign-off certifies their right to contribute, so never add it on their behalf without asking. Say in the PR that it was prepared with an AI agent. `board_status` shows the user's topics and linked pull requests.

Otherwise (no Fuutu MCP): search https://app.fuutustack.com/community in the browser, run the same scope check, and hand the user the draft text to post there themselves — or, as a fallback, a GitHub issue from the templates.
