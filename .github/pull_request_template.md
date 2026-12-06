> ⚠️ **Target `develop`, not `main`** — if the base branch says `main`, change it to `develop`. Only hotfixes target `main` directly.

## Description

<!-- Brief description of what this PR does -->

## Type of Change

<!-- Check all that apply -->

- [ ] `feat:` — new feature (minor bump)
- [ ] `fix:` — bug fix (patch bump)
- [ ] `breaking:` — breaking change (major bump)
- [ ] `docs:` — documentation only
- [ ] `chore:` — tooling, deps, refactoring

## Related Issue

<!-- Link to issue: Closes #123, Fixes #456 -->

Hub topic: <!-- https://app.fuutustack.com/community/<number> — the Community Hub topic this PR implements (comment there first and wait for "In progress") -->

## Changes

<!-- List the key changes -->

-

## Checklist

- [ ] Every commit is signed off (`git commit -s`), and I agree to the contribution terms in [CONTRIBUTING.md](../CONTRIBUTING.md#contribution-terms)
- [ ] PR title follows [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `breaking:`, `docs:`, `chore:`)
- [ ] Branch targets `develop` (or `main` for hotfixes)
- [ ] `pnpm check` passes (lint + types + tests)
- [ ] No `console.log` — using `@fuutu/logs` for any new logging
- [ ] No hardcoded config — using `@fuutu/<domain>/config` or `@fuutu/config`
- [ ] All user-visible strings are i18n'd (`useTranslations()` / `getTranslations()`)
- [ ] All user input validated with Zod
- [ ] No new `any` types or `@ts-ignore`
- [ ] Tests added for new functionality
- [ ] No secrets, API keys, or credentials in the diff
- [ ] If an AI agent helped, I reviewed every line and say so in the description; my own sign-off certifies the contribution
- [ ] Provider interfaces used (no direct concrete provider imports)
- [ ] If this pull request is merged, list me on the contributors page at fuutustack.com with my GitHub username, avatar and profile link. (Optional. Withdraw any time: privacy@fuutustack.com.)
