---
name: build-ai-chat
description: Use when changing the AI chat or building on the AI SDK — a new chat tool or approval, another model, a new message part or AI Elements component, streaming, metering or chat UI states (stop, regenerate, edit, errors, credits).
metadata:
  fuutu-source: repo
  fuutu-category: blueprint
---

# Build on the AI chat

The chat runs on the Vercel AI SDK (`ai`, `@ai-sdk/react`) and AI Elements components adapted into the kit. Parts of this skill follow `vercel/ai` `skills/ai-sdk` and `vercel/ai-elements` (Apache-2.0, © Vercel).

## 1 · Read the installed version, not your memory

The AI SDK changes between majors (`system` → `instructions`, `maxSteps` → `stopWhen`, `UIMessage` parts, tool approvals). Before you use an API:

1. Check the installed version: `node -p "require('./packages/ai/node_modules/ai/package.json').version"`.
2. Read the docs that ship with it: `packages/ai/node_modules/ai/docs/` and the types in `packages/ai/node_modules/ai/dist/index.d.ts`. Search with `grep -rln "<name>" packages/ai/node_modules/ai/docs`.
3. Copy the shape of existing kit code before you invent your own.

## 2 · Where things live

| Layer | File | Owns |
|---|---|---|
| Provider + models | `packages/ai/src/providers/*`, `src/config.ts` (`aiConfig.chatModels`, `chatCapabilities`, `chatInstructions`, `chatMaxSteps`, attachment limits), `src/chat-models.ts` (`resolveChatModel`) | `languageModel(id)`; `AI_PROVIDER=mock` for tests, E2E and demos |
| Stream | `packages/ai/src/chat/create-chat-stream.ts` | `streamText` → UI message stream, usage, outcome, signed approvals |
| API | `packages/api/src/modules/chat/messages/procedures/send.ts` | `POST /chat/messages/send`: submit · regenerate · approve, credits before writes, save on end, metering |
| Tools | `packages/api/src/modules/chat/tools/app-chat-tools.ts` (app-owned) | your tools; kit examples in `kit-chat-tools.ts` |
| Persistence | `packages/db/prisma/queries/chat.ts` | `saveChatMessage`, `deleteChatMessagesFrom` (parts + metadata as JSON) |
| UI | `apps/saas/src/modules/app/chat/` + `apps/saas/src/components/ai-elements/` | `useChat` + `OrpcChatTransport`, layout, composer, parts |

## 3 · Recipes

- **Tool**: add it to `appChatTools` with `defineChatTool(ctx => ({ tool: tool({...}) }))`. Zod `inputSchema`, scope every query by `ctx.userId` / `ctx.organizationId`, and call `requireChatPermission(ctx, PERMISSIONS.<…>)` with the permission the matching API call needs. Every tool asks the user first; `approval: "auto"` only for read-only tools without private data. Add the display name under `chat.tool.names.<name>` in every locale.
- **Model**: extend `aiConfig.chatModels` (`{ id, label, attachments, provider?, contextWindow?, reasoning?, webSearch?, imageGeneration? }` — the last three gate the capability toggles). The API only accepts listed ids; the composer shows the model selector from two on. In development the mock models are listed next to the real ones.
- **Capabilities**: `aiConfig.chatCapabilities` (reasoning · search · image), combinable toggles per message, sent as `capabilities: { reasoning?: "low"|"medium"|"high", search?, image? }`. The API rejects one the model does not support (`modelSupports`). Reasoning → the `reasoning` call option; web search on OpenRouter → the model's `:online` variant; image → the `generateImage` tool (`activeTools` offers it only when on) → `generateChatImage` → the configured image model (`aiConfig.image` from `AI_IMAGE_PROVIDER` / `AI_IMAGE_MODEL`, any AI SDK `ImageModel` via `generateImage`, stored inline as a data URL up to `chatMaxImageBytes`); the toggle is offered only when an image model is configured — outside production the demo painter stands in. `demo: true` (marked "Demo", never offered in production) answers search with the mock's scripted output. `creditSurcharge` bills provider fees on top of the tokens: per web-search request (`SEARCH_CREDIT_SURCHARGE`, ≈ $0.02) and per image (`IMAGE_CREDIT_SURCHARGE`, ≈ $0.04) — match them to your provider and credit price; demo output is free. The last reply's `metadata.capabilities` restores them when a chat opens; a new chat starts with the browser's last choice. `chatInstructionsFor(capabilities)` adds a `Capabilities: …` line.
- **OpenRouter**: `AI_PROVIDER=openrouter`, `AI_API_KEY=<key>` (optional `AI_BASE_URL`, `AI_MODEL`); it runs on the installed `@ai-sdk/openai` over Chat Completions. Reasoning text and image output need `@openrouter/ai-sdk-provider` (a new dependency — ask first).
- **AI Elements component**: `pnpm dlx shadcn@4.21.4 add @ai-elements/<name>` from `apps/saas`, then revert any changes the CLI makes to `pnpm-workspace.yaml`, `package.json` or `src/components/ui`, and adapt the file:
  - imports from `@fuutu/ui`
  - every visible string via `useTranslations("chat.…")`
  - semantic tokens only
  - `motion-reduce:` on every animation
  - no new runtime dependencies without asking
  - a header comment naming the source and Apache-2.0
- **Mock reply**: when a flow needs a scripted case, extend `mockReply()` in `packages/ai/src/providers/mock.ts` by keyword or capability (it streams text, reasoning, tool calls, sources and files).
- **Showcase parts** (`chat-message-parts.tsx`): reasoning with 3+ lines → chain of thought; `source-url` parts → sources + inline citations (`[n]` in the text); assistant `file` images → `Image` (data URLs only, never remote); the `createPlan` tool → plan + tasks; a complete ```html block → artifact, opened in the code view; the preview is static (`web-preview.tsx`: `sandbox=""`, `<meta http-equiv>` stripped, CSP without network) and runs scripts only after the user's "Run scripts" — per artifact, never remembered, because the CSP does not stop navigation (`location=`, links, WebRTC).

## 4 · Invariants

- System instructions, tools and models are server-owned; the client sends only messages, ids and approvals.
- Check credits (`assertAiCredits`, org vs personal) before any write; bill reported tokens on end, aborted replies included.
- Personal `/chat` never scopes by the active organization; org chat scopes by the URL slug.
- Approvals are HMAC-signed by the server; never trust an approval the server did not issue.
- A tool never has more rights than its caller: `ctx.can` checks the org role (or the system role in a personal chat) on every call.
- Errors reach the user as generic text; details go to `createLogger`.

## 5 · Test

- Stream and approval logic: `packages/ai/src/__tests__/create-chat-stream.test.ts` with `MockLanguageModelV4`.
- API behaviour: `packages/api/src/__tests__/chat-send.test.ts` through the RPC handler with the mock provider.
- The whole flow: `apps/saas/tests/chat.spec.ts`, where E2E servers run `AI_PROVIDER=mock`.
- Then the gates: `pnpm check && pnpm check-types && pnpm test && pnpm check-translations`, plus `check-in-browser`.
