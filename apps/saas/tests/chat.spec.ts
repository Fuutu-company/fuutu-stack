import type { Page } from "@playwright/test";
import { featureOff } from "./features";
import { expect, test } from "./fixtures";

test.skip(...featureOff("aiChat"));

/**
 * The AI chat against the real API and database with the scripted `mock`
 * provider (E2E servers run with AI_PROVIDER=mock): replies stream as AI
 * SDK UI message chunks, are saved with their parts and billed to the
 * seeded Acme organization. The mock answers by keyword — "time" calls a
 * tool, "rename" asks for approval, "slow" streams slowly, "error" fails.
 */

const ORG_CHAT = "/organizations/acme/chat";

function composer(page: Page) {
	return page.getByRole("textbox", { name: /message the assistant/i });
}

/** Opens a new org chat and sends `text`; resolves once the URL has the id. */
async function startChat(page: Page, text: string) {
	await page.goto(ORG_CHAT);
	await expect(composer(page)).toBeEnabled({ timeout: 15_000 });
	await composer(page).fill(text);
	await composer(page).press("Enter");
	await expect(page).toHaveURL(/[?&]c=[a-z0-9]+/, { timeout: 15_000 });
}

const log = (page: Page) => page.getByRole("log");

test.describe("AI chat", () => {
	test("new chat shows the empty state, suggestions and the history panel", async ({
		page,
	}) => {
		await page.goto(ORG_CHAT);
		await expect(
			page.getByRole("heading", { name: /how can i help/i }),
		).toBeVisible({ timeout: 15_000 });
		await expect(
			page.getByRole("button", { name: /what time is it/i }),
		).toBeVisible();
		await expect(
			page.getByRole("navigation", { name: /chats/i }),
		).toBeVisible();
		// No card around the chat: it fills the content column.
		const box = await composer(page).boundingBox();
		expect(box?.width ?? 0).toBeGreaterThan(400);
	});

	test("send → stream → persist → reload: reasoning, markdown and code survive a reload", async ({
		page,
	}) => {
		const text = `Persist me ${Date.now()}`;
		await startChat(page, text);

		await expect(log(page).getByText(text).first()).toBeVisible();
		await expect(
			log(page)
				.getByText(/mock provider/i)
				.first(),
		).toBeVisible({
			timeout: 15_000,
		});
		await expect(log(page).getByText("greet(name: string)")).toBeVisible();
		await expect(log(page).getByText(/thought for/i)).toBeVisible();

		// The first message titles the conversation.
		await expect(
			page.getByRole("navigation", { name: /chats/i }).getByText(text),
		).toBeVisible();

		await page.reload();
		await expect(log(page).getByText(text).first()).toBeVisible({
			timeout: 15_000,
		});
		await expect(
			log(page)
				.getByText(/mock provider/i)
				.first(),
		).toBeVisible();
		await expect(log(page).getByText("greet(name: string)")).toBeVisible();
	});

	test("runs a tool on its own and shows its status and result", async ({
		page,
	}) => {
		await startChat(page, "What time is it?");
		await expect(
			log(page).getByRole("button", { name: /current time.*completed/i }),
		).toBeVisible({ timeout: 15_000 });
		await expect(log(page).getByText(/the tool returned/i)).toBeVisible();
	});

	test("a tool that needs approval runs only after Approve", async ({
		page,
	}) => {
		const title = `Approved ${Date.now()}`;
		await startChat(page, `Rename this chat to "${title}"`);

		await expect(log(page).getByText(/allow it\?/i)).toBeVisible({
			timeout: 15_000,
		});
		await expect(
			page
				.getByRole("navigation", { name: /chats/i })
				.getByText(title, { exact: true }),
		).toHaveCount(0);

		await page.getByRole("button", { name: /^approve$/i }).click();
		await expect(
			log(page).getByText(/you approved this action/i),
		).toBeVisible();
		await expect(log(page).getByText(/the tool returned/i)).toBeVisible({
			timeout: 15_000,
		});
		await expect(
			page
				.getByRole("navigation", { name: /chats/i })
				.getByText(title, { exact: true }),
		).toBeVisible({ timeout: 15_000 });

		// The decision and the result are stored.
		await page.reload();
		await expect(log(page).getByText(/you approved this action/i)).toBeVisible({
			timeout: 15_000,
		});
	});

	test("a denied tool does not run and the assistant answers without it", async ({
		page,
	}) => {
		const title = `Denied ${Date.now()}`;
		await startChat(page, `Rename this chat to "${title}"`);
		await page.getByRole("button", { name: /^deny$/i }).click({
			timeout: 15_000,
		});
		await expect(log(page).getByText(/you denied this action/i)).toBeVisible();
		await expect(log(page).getByText(/did not run that action/i)).toBeVisible({
			timeout: 15_000,
		});
		await expect(
			page
				.getByRole("navigation", { name: /chats/i })
				.getByText(title, { exact: true }),
		).toHaveCount(0);
	});

	test("stop ends a reply early and keeps the partial text", async ({
		page,
	}) => {
		await startChat(page, "please be slow");
		await expect(log(page).getByText(/paragraph 1/i)).toBeVisible({
			timeout: 15_000,
		});
		await page.getByRole("button", { name: /stop generating/i }).click();
		await expect(
			page.getByRole("button", { name: /send message/i }),
		).toBeVisible();
		await expect(log(page).getByText(/paragraph 12/i)).toHaveCount(0);

		await page.reload();
		await expect(log(page).getByText(/paragraph 1/i)).toBeVisible({
			timeout: 15_000,
		});
		await expect(log(page).getByText(/paragraph 12/i)).toHaveCount(0);
	});

	test("edit the last message replaces it and its reply", async ({ page }) => {
		const first = `First draft ${Date.now()}`;
		const second = `Second draft ${Date.now()}`;
		await startChat(page, first);
		await expect(
			log(page)
				.getByText(/mock provider/i)
				.first(),
		).toBeVisible({
			timeout: 15_000,
		});

		await log(page).getByText(first).first().hover();
		await page.getByRole("button", { name: /edit message/i }).click();
		const editor = page.getByRole("textbox", { name: /edit your message/i });
		await editor.fill(second);
		await editor.press("Enter");

		await expect(log(page).getByText(`You said: ${second}`)).toBeVisible({
			timeout: 15_000,
		});
		await expect(log(page).getByText(first)).toHaveCount(0);

		await page.reload();
		await expect(log(page).getByText(`You said: ${second}`)).toBeVisible({
			timeout: 15_000,
		});
		await expect(log(page).getByText(first)).toHaveCount(0);
	});

	test("an edit whose reply fails keeps the previous messages, and retry re-sends the edit", async ({
		page,
	}) => {
		const original = `Keep me ${Date.now()}`;
		await startChat(page, original);
		await expect(log(page).getByText(`You said: ${original}`)).toBeVisible({
			timeout: 15_000,
		});

		await log(page).getByText(original).first().hover();
		await page.getByRole("button", { name: /edit message/i }).click();
		const editor = page.getByRole("textbox", { name: /edit your message/i });
		await editor.fill("simulate an outage");
		await editor.press("Enter");
		await expect(
			page.getByText(/something went wrong while answering/i),
		).toBeVisible({ timeout: 15_000 });

		const retried = page.waitForRequest("**/api/rpc/chat/messages/send");
		await page.getByRole("button", { name: /^retry$/i }).click();
		const body = JSON.parse((await retried).postData() ?? "{}").json;
		expect(body).toMatchObject({
			trigger: "submit",
			message: { parts: [{ type: "text", text: "simulate an outage" }] },
		});
		await expect(
			page.getByText(/something went wrong while answering/i),
		).toBeVisible({ timeout: 15_000 });

		// Nothing of the conversation was lost.
		await page.reload();
		await expect(log(page).getByText(`You said: ${original}`)).toBeVisible({
			timeout: 15_000,
		});
		await expect(log(page).getByText("simulate an outage")).toHaveCount(0);
	});

	test("regenerate replaces the last reply", async ({ page }) => {
		await startChat(page, `Regenerate ${Date.now()}`);
		await expect(
			log(page)
				.getByText(/mock provider/i)
				.first(),
		).toBeVisible({
			timeout: 15_000,
		});
		await page.getByRole("button", { name: /^regenerate$/i }).click();
		await expect(
			page.getByRole("button", { name: /send message/i }),
		).toBeVisible({ timeout: 15_000 });
		// One reply replaced, not a second one appended.
		await expect(log(page).getByText(/^You said:/)).toHaveCount(1);
		await page.reload();
		await expect(log(page).getByText(/^You said:/)).toHaveCount(1, {
			timeout: 15_000,
		});
	});

	test("a reply cut off by a provider error keeps the partial text and offers retry", async ({
		page,
	}) => {
		await startChat(page, "trigger an error please");
		await expect(log(page).getByText(/fail midway/i)).toBeVisible({
			timeout: 15_000,
		});
		await expect(
			page.getByText(/something went wrong while answering/i),
		).toBeVisible();
		await expect(page.getByRole("button", { name: /^retry$/i })).toBeVisible();
	});

	test("never loads remote images from a reply (no data exfiltration)", async ({
		page,
	}) => {
		const leaked: string[] = [];
		await page.route("https://evil.example/**", async (route) => {
			leaked.push(route.request().url());
			await route.abort();
		});
		await startChat(page, "Show me the image please");
		await expect(log(page).getByText(/the chart you asked for/i)).toBeVisible({
			timeout: 15_000,
		});
		await expect(log(page).getByText(/an inline one/i)).toBeVisible();
		await page.waitForLoadState("networkidle");
		expect(leaked).toEqual([]);
		// Markdown images are blocked, raw HTML stays text: no <img> at all.
		await expect(log(page).getByText(/image blocked: chart/i)).toBeVisible();
		await expect(log(page).locator(".is-assistant img")).toHaveCount(0);
	});

	test("a reply still running elsewhere is retryable and keeps the composer usable", async ({
		page,
	}) => {
		// Wire shape of the API's one-reply-per-conversation lock (409).
		await page.route("**/api/rpc/chat/messages/send", async (route) => {
			await route.fulfill({
				status: 409,
				contentType: "application/json",
				body: JSON.stringify({
					json: {
						defined: false,
						code: "CONFLICT",
						status: 409,
						message: "A reply is still being written in this conversation.",
						data: { reason: "reply-in-progress" },
					},
				}),
			});
		});
		await startChat(page, "Hello twice");
		await expect(page.getByText(/still being written/i)).toBeVisible({
			timeout: 15_000,
		});
		await expect(page.getByRole("button", { name: /^retry$/i })).toBeVisible();
		await expect(composer(page)).toBeEnabled();
	});

	test("an exhausted AI credit balance shows a top-up link", async ({
		page,
	}) => {
		// Wire shape of the API's credit gate (chat-send.test.ts: 402 before
		// anything is saved) — the personal balance of the seed user may
		// differ per environment, so the answer is fixed here.
		await page.route("**/api/rpc/chat/messages/send", async (route) => {
			await route.fulfill({
				status: 402,
				contentType: "application/json",
				body: JSON.stringify({
					json: {
						defined: false,
						code: "PAYMENT_REQUIRED",
						status: 402,
						message: "AI credits exhausted",
						data: { meterKey: "ai_tokens" },
					},
				}),
			});
		});
		await page.goto("/chat");
		await expect(composer(page)).toBeEnabled({ timeout: 15_000 });
		await composer(page).fill("Hello");
		await composer(page).press("Enter");

		await expect(page.getByText(/out of ai credits/i)).toBeVisible({
			timeout: 15_000,
		});
		await expect(
			page.getByRole("link", { name: /top up credits/i }),
		).toHaveAttribute("href", "/settings/credits");
	});
});

test.describe("AI chat on a phone-width viewport", () => {
	test.use({ viewport: { width: 375, height: 800 } });

	test("history collapses into a drawer and the composer gets the full width", async ({
		page,
	}) => {
		await page.goto(ORG_CHAT);
		await expect(composer(page)).toBeVisible({ timeout: 15_000 });
		const box = await composer(page).boundingBox();
		expect(box?.width ?? 0).toBeGreaterThan(250);

		await page.getByRole("button", { name: /^conversations$/i }).click();
		const drawer = page.getByRole("dialog", { name: /conversations/i });
		await expect(drawer).toBeVisible();
		// The action on top (an untitled chat in the list has the same name).
		await expect(
			drawer.getByRole("button", { name: /new conversation/i }).first(),
		).toBeVisible();

		await page.getByRole("button", { name: /close conversations/i }).click();
		await expect(drawer).toBeHidden();
	});
});
