import type { Page } from "@playwright/test";
import { featureOff } from "./features";
import { expect, test } from "./fixtures";

test.skip(...featureOff("aiChat"));

/**
 * The AI chat against the real API and database with the scripted `mock`
 * provider (E2E servers run with AI_PROVIDER=mock): replies stream as AI
 * SDK UI message chunks, are saved with their parts and billed to the
 * seeded Acme organization. The mock answers by keyword — "time" calls a
 * tool, "rename" asks for approval, "slow" streams slowly, "error" fails,
 * "plan" shows plan steps, "html" an artifact — and by capability (web
 * search → sources, image generation → the image tool, reasoning → steps).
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

/** The conversation's title in the chat header. */
/**
 * The open conversation's stored title — the header shows none. Read
 * through the API with the page's session.
 */
async function storedTitle(page: Page): Promise<string | undefined> {
	const id = new URL(page.url()).searchParams.get("c");
	if (!id) return undefined;
	return page.evaluate(async (conversationId) => {
		const org = await (
			await fetch(
				"/api/auth/organization/get-full-organization?organizationSlug=acme",
			)
		).json();
		const response = await fetch("/api/rpc/chat/conversations/list", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ json: { organizationId: org.id, limit: 100 } }),
		});
		const items: Array<{ id: string; title: string }> = (await response.json())
			.json.items;
		return items.find((c) => c.id === conversationId)?.title;
	}, id);
}

/** Unique per call, also across parallel workers (Date.now() can collide). */
const uid = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/** The reply finished (its actions are shown). */
async function replyDone(page: Page) {
	await expect(
		page.getByRole("button", { name: /^regenerate$/i }).last(),
	).toBeVisible({ timeout: 15_000 });
}

const searchButton = (page: Page) =>
	page.getByRole("button", { name: /^search chats$/i });
const newChatButton = (page: Page) =>
	page.getByRole("button", { name: /^new chat$/i });

/** Switches capabilities on in the composer's Tools menu. */
async function enableTools(page: Page, ...names: RegExp[]) {
	await page.getByRole("button", { name: /^tools$/i }).click();
	for (const name of names) {
		await page.getByRole("menuitemcheckbox", { name }).click();
	}
	await page.keyboard.press("Escape");
}

test.describe("AI chat", () => {
	test("new chat shows the empty state and suggestions — no side panel", async ({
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
			page.getByRole("navigation", { name: /^chats$/i }),
		).toHaveCount(0);
		// No card around the chat: it fills the content column.
		const box = await composer(page).boundingBox();
		expect(box?.width ?? 0).toBeGreaterThan(400);
	});

	test("send → stream → persist → reload: reasoning, markdown and code survive a reload", async ({
		page,
	}) => {
		const text = `Persist me ${uid()}`;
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
		await expect.poll(() => storedTitle(page)).toBe(text);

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
		const title = `Approved ${uid()}`;
		await startChat(page, `Rename this chat to "${title}"`);

		await expect(log(page).getByText(/allow it\?/i)).toBeVisible({
			timeout: 15_000,
		});
		expect(await storedTitle(page)).not.toBe(title);

		await page.getByRole("button", { name: /^approve$/i }).click();
		await expect(
			log(page).getByText(/you approved this action/i),
		).toBeVisible();
		await expect(log(page).getByText(/the tool returned/i)).toBeVisible({
			timeout: 15_000,
		});
		await expect.poll(() => storedTitle(page)).toBe(title);

		// The decision and the result are stored.
		await page.reload();
		await expect(log(page).getByText(/you approved this action/i)).toBeVisible({
			timeout: 15_000,
		});
	});

	test("a denied tool does not run and the assistant answers without it", async ({
		page,
	}) => {
		const title = `Denied ${uid()}`;
		await startChat(page, `Rename this chat to "${title}"`);
		await page.getByRole("button", { name: /^deny$/i }).click({
			timeout: 15_000,
		});
		await expect(log(page).getByText(/you denied this action/i)).toBeVisible();
		await expect(log(page).getByText(/did not run that action/i)).toBeVisible({
			timeout: 15_000,
		});
		expect(await storedTitle(page)).not.toBe(title);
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
		const first = `First draft ${uid()}`;
		const second = `Second draft ${uid()}`;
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
		const original = `Keep me ${uid()}`;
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
		await startChat(page, `Regenerate ${uid()}`);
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

	/** The API's 402 credit gate with the given data (wire shape above). */
	async function refuseCredits(page: Page, data: Record<string, unknown>) {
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
						data: { meterKey: "ai_tokens", ...data },
					},
				}),
			});
		});
	}

	// QA B09: an admin's cap on the member showed "out of AI credits" with
	// "Top up credits" — buying does not lift a cap, and the org had credits.
	test("a member cap set by an admin says so, without a top-up link", async ({
		page,
	}) => {
		await refuseCredits(page, {
			memberLimit: true,
			required: 40,
			remaining: 0,
		});
		await page.goto("/organizations/acme/chat");
		await expect(composer(page)).toBeEnabled({ timeout: 15_000 });
		await composer(page).fill("Hello");
		await composer(page).press("Enter");

		await expect(page.getByText(/your ai limit is reached/i)).toBeVisible({
			timeout: 15_000,
		});
		await expect(page.getByText(/ask an admin to raise it/i)).toBeVisible();
		await expect(page.getByText(/out of ai credits/i)).toHaveCount(0);
		await expect(
			page.getByRole("link", { name: /top up credits/i }),
		).toHaveCount(0);
	});

	// QA B09: "used up" while 1,243 credits were left — the request reserved
	// more (history estimate plus web search and image).
	test("a request that needs more than is left says how much", async ({
		page,
	}) => {
		await refuseCredits(page, { required: 3400, remaining: 1243 });
		await page.goto("/chat");
		await expect(composer(page)).toBeEnabled({ timeout: 15_000 });
		await composer(page).fill("Hello");
		await composer(page).press("Enter");

		await expect(
			page.getByText(/not enough ai credits for this message/i),
		).toBeVisible({ timeout: 15_000 });
		await expect(page.getByText(/3,400.*1,243 are left/)).toBeVisible();
		await expect(page.getByText(/used up/i)).toHaveCount(0);
		await expect(
			page.getByRole("link", { name: /top up credits/i }),
		).toHaveAttribute("href", "/settings/credits");
	});
});

test.describe("AI chat: + menu, search and the AI Elements showcase", () => {
	test("+ → New chat leaves a conversation, also after collapsing the app sidebar", async ({
		page,
	}) => {
		// Regression: the old history panel collapsed to width 0 but its
		// content stayed on screen and covered the header buttons, so
		// "new chat" did nothing. Playwright clicks only the topmost element.
		const text = `Leave me ${uid()}`;
		await startChat(page, text);
		await replyDone(page);

		await page
			.getByRole("button", { name: /toggle navigation/i })
			.first()
			.click();
		await expect(page.locator("[data-slot=sidebar-gap]")).toHaveAttribute(
			"data-state",
			"collapsed",
		);

		await newChatButton(page).click();
		await expect(page).not.toHaveURL(/[?&]c=/);
		await expect(
			page.getByRole("heading", { name: /how can i help/i }),
		).toBeVisible();
		await expect(log(page)).toHaveCount(0);

		// Restore the sidebar for the next tests (the state is a cookie).
		await page
			.getByRole("button", { name: /toggle navigation/i })
			.first()
			.click();

		// ⌘/Ctrl + Shift + O does the same from a conversation.
		await page.goBack();
		await expect(log(page).getByText(text).first()).toBeVisible({
			timeout: 15_000,
		});
		await page.keyboard.press("ControlOrMeta+Shift+O");
		await expect(page).not.toHaveURL(/[?&]c=/);
	});

	test("search chats: open, filter, select, rename and delete", async ({
		page,
	}) => {
		const unique = `Searchable ${uid()}`;
		let sends = 0;
		page.on("request", (request) => {
			if (request.url().includes("/chat/messages/send")) sends += 1;
		});
		await startChat(page, unique);
		await replyDone(page);
		const url = page.url();
		await newChatButton(page).click();
		await expect(page).not.toHaveURL(/[?&]c=/);

		// Open with ⌘/Ctrl + K, filter by title, pick with Enter.
		await page.keyboard.press("ControlOrMeta+k");
		const dialog = page.getByRole("dialog", { name: /search chats/i });
		await expect(dialog).toBeVisible();
		const search = dialog.getByRole("combobox", { name: /search chats/i });
		await search.fill(unique);
		await expect(dialog.getByRole("option", { name: unique })).toBeVisible({
			timeout: 15_000,
		});
		await expect(dialog.getByRole("option")).toHaveCount(2);
		await search.press("ArrowDown");
		await search.press("Enter");
		await expect(dialog).toBeHidden();
		await expect(page).toHaveURL(url);
		await expect(log(page).getByText(unique).first()).toBeVisible();
		// Regression: coming back to a new chat must not send its first
		// message again — the stored conversation is shown as it is.
		await replyDone(page);
		await page.waitForLoadState("networkidle");
		await expect(log(page).locator(".is-user")).toHaveCount(1);
		expect(sends).toBe(1);

		// Rename inline with F2.
		const renamed = `${unique} renamed`;
		await searchButton(page).click();
		await search.fill(unique);
		await expect(dialog.getByRole("option", { name: unique })).toBeVisible({
			timeout: 15_000,
		});
		// The filtered list, not the previous one still shown while it loads.
		await expect(dialog.getByRole("option")).toHaveCount(2);
		await search.press("ArrowDown");
		await search.press("F2");
		const title = dialog.getByRole("textbox", { name: /new title/i });
		await title.fill(renamed);
		await title.press("Enter");
		await expect(dialog.getByRole("option", { name: renamed })).toBeVisible({
			timeout: 15_000,
		});
		await page.keyboard.press("Escape");
		await expect.poll(() => storedTitle(page)).toBe(renamed);

		// Delete the open chat with its button: back to a new chat.
		await page.keyboard.press("ControlOrMeta+k");
		await search.fill(renamed);
		const option = dialog.getByRole("option", { name: renamed });
		await option.hover();
		await option.getByRole("button", { name: /^delete/i }).click();
		await dialog.getByRole("button", { name: /^delete$/i }).click();
		await expect(page.getByText(/chat deleted/i)).toBeVisible();
		await expect(dialog.getByText(/no chats match/i)).toBeVisible({
			timeout: 15_000,
		});
		await page.keyboard.press("Escape");
		await expect(page).not.toHaveURL(/[?&]c=/);
	});

	test("deleting the open chat from the search starts a new chat, never a load error (QA B14)", async ({
		page,
	}) => {
		const failedLoads: number[] = [];
		page.on("response", (response) => {
			if (
				response.url().includes("/chat/messages/list") &&
				response.status() >= 400
			) {
				failedLoads.push(response.status());
			}
		});
		const unique = `Delete me ${uid()}`;
		await startChat(page, unique);
		await replyDone(page);

		await page.keyboard.press("ControlOrMeta+k");
		const dialog = page.getByRole("dialog", { name: /search chats/i });
		const search = dialog.getByRole("combobox", { name: /search chats/i });
		await search.fill(unique);
		await expect(dialog.getByRole("option", { name: unique })).toBeVisible({
			timeout: 15_000,
		});
		await expect(dialog.getByRole("option")).toHaveCount(2);
		await search.press("ArrowDown");
		// ⌘/Ctrl + ⌫ asks to delete the highlighted chat.
		await search.press("ControlOrMeta+Backspace");
		await dialog.getByRole("button", { name: /^delete$/i }).click();
		await expect(page.getByText(/chat deleted/i)).toBeVisible();
		await page.keyboard.press("Escape");

		await expect(page).not.toHaveURL(/[?&]c=/);
		await expect(
			page.getByRole("heading", { name: /how can i help/i }),
		).toBeVisible({ timeout: 15_000 });
		await expect(
			page.getByRole("alert").filter({ hasText: /could not be loaded/i }),
		).toHaveCount(0);
		await page.waitForLoadState("networkidle");
		expect(failedLoads).toEqual([]);
	});

	test("an unknown or deleted ?c= id shows a new chat, not a load error (QA B14)", async ({
		page,
	}) => {
		await page.goto(`${ORG_CHAT}?c=does-not-exist-0000`);
		await expect(
			page.getByRole("heading", { name: /how can i help/i }),
		).toBeVisible({ timeout: 15_000 });
		await expect(
			page.getByRole("alert").filter({ hasText: /could not be loaded/i }),
		).toHaveCount(0);
		// The stale id leaves the address bar; the composer is ready.
		await expect(page).not.toHaveURL(/[?&]c=/);
		await expect(composer(page)).toBeEnabled();
	});

	test("chat times in the search are never in the future (QA B15)", async ({
		page,
	}) => {
		const unique = `Clock skew ${uid()}`;
		await startChat(page, unique);
		await replyDone(page);
		// The browser clock runs behind the server's: the chat was "updated"
		// minutes ahead from the page's point of view.
		await page.clock.setFixedTime(new Date(Date.now() - 10 * 60_000));
		await page.keyboard.press("ControlOrMeta+k");
		const dialog = page.getByRole("dialog", { name: /search chats/i });
		const search = dialog.getByRole("combobox", { name: /search chats/i });
		await search.fill(unique);
		const option = dialog.getByRole("option", { name: new RegExp(unique) });
		await expect(option).toBeVisible({ timeout: 15_000 });
		// Never "in 2 seconds": the title and the time share no space in the text.
		await expect(option).not.toContainText(
			/in (\d+|an?) (second|minute|hour)/i,
		);
	});

	test("switching the model sends it and the reply follows it", async ({
		page,
	}) => {
		await page.goto(ORG_CHAT);
		await expect(composer(page)).toBeEnabled({ timeout: 15_000 });
		await page.getByRole("button", { name: /^model: mock fast/i }).click();
		const dialog = page.getByRole("dialog", { name: /choose a model/i });
		await dialog.getByRole("combobox").fill("reason");
		await dialog.getByRole("option", { name: /mock reasoning/i }).click();
		await expect(
			page.getByRole("button", { name: /^model: mock reasoning/i }),
		).toBeVisible();

		const sent = page.waitForRequest("**/api/rpc/chat/messages/send");
		await composer(page).fill("Think about this");
		await composer(page).press("Enter");
		const body = JSON.parse((await sent).postData() ?? "{}").json;
		expect(body).toMatchObject({ model: "mock-reasoning", capabilities: {} });
		// The reasoning model thinks in steps: a chain of thought.
		await expect(
			log(page).getByRole("button", { name: /reasoned in 5 steps/i }),
		).toBeVisible({ timeout: 15_000 });

		// A text-only model hides the attachment button.
		await page.getByRole("button", { name: /^model: mock reasoning/i }).click();
		await dialog.getByRole("option", { name: /mock mini/i }).click();
		await expect(
			page.getByRole("button", { name: /add photos or files/i }),
		).toHaveCount(0);
	});

	test("an attached image is sent with the message and shown in it", async ({
		page,
	}) => {
		await page.goto(ORG_CHAT);
		await expect(composer(page)).toBeEnabled({ timeout: 15_000 });

		// Dropped anywhere on the page, a file becomes an attachment.
		await page.evaluate(() => {
			const transfer = new DataTransfer();
			transfer.items.add(
				new File(["%PDF-1.4"], "notes.pdf", { type: "application/pdf" }),
			);
			for (const type of ["dragenter", "dragover", "drop"]) {
				document.body.dispatchEvent(
					new DragEvent(type, {
						bubbles: true,
						cancelable: true,
						dataTransfer: transfer,
					}),
				);
			}
		});
		await page.getByRole("button", { name: /remove notes\.pdf/i }).click();

		// A 1×1 PNG, attached through the file input (the paperclip opens it).
		const png = Buffer.from(
			"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
			"base64",
		);
		await page.getByLabel(/upload files/i).setInputFiles({
			name: "pixel.png",
			mimeType: "image/png",
			buffer: png,
		});
		await expect(
			page.getByRole("button", { name: /remove pixel\.png/i }),
		).toBeVisible();

		const sent = page.waitForRequest("**/api/rpc/chat/messages/send");
		await composer(page).fill("What is in this image?");
		await composer(page).press("Enter");
		const body = JSON.parse((await sent).postData() ?? "{}").json;
		expect(body.message.parts).toContainEqual(
			expect.objectContaining({
				type: "file",
				mediaType: "image/png",
				filename: "pixel.png",
			}),
		);
		await expect(log(page).getByRole("img", { name: "pixel.png" })).toBeVisible(
			{
				timeout: 15_000,
			},
		);
	});

	test("web search answers with sources and inline citations", async ({
		page,
	}) => {
		await page.goto(ORG_CHAT);
		await expect(composer(page)).toBeEnabled({ timeout: 15_000 });
		await enableTools(page, /web search/i);
		await expect(
			page.getByRole("button", { name: /turn off web search/i }),
		).toBeVisible();
		const sent = page.waitForRequest("**/api/rpc/chat/messages/send");
		await composer(page).fill("What is new in chat UIs?");
		await composer(page).press("Enter");
		expect(JSON.parse((await sent).postData() ?? "{}").json).toMatchObject({
			capabilities: { search: true },
		});
		await expect(
			log(page).getByRole("button", { name: /used 3 sources/i }),
		).toBeVisible({ timeout: 15_000 });
		await expect(log(page).locator("a[data-citation]")).toHaveCount(3);
		await log(page)
			.getByRole("button", { name: /used 3 sources/i })
			.click();
		await expect(
			log(page)
				.getByRole("link", { name: /web speech api/i })
				.last(),
		).toHaveAttribute("target", "_blank");
	});

	test("capabilities combine, stay with the conversation and are gated by the model", async ({
		page,
	}) => {
		await page.goto(ORG_CHAT);
		await expect(composer(page)).toBeEnabled({ timeout: 15_000 });
		await enableTools(page, /reasoning/i, /image generation/i);
		await expect(
			page.getByRole("button", { name: /turn off reasoning · medium/i }),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: /turn off image generation/i }),
		).toBeVisible();

		const sent = page.waitForRequest("**/api/rpc/chat/messages/send");
		await composer(page).fill(`A lake at sunset ${uid()}`);
		await composer(page).press("Enter");
		expect(JSON.parse((await sent).postData() ?? "{}").json).toMatchObject({
			capabilities: { reasoning: "medium", image: true },
		});
		// The image tool painted it (inline data, no network); reasoning ran.
		const image = log(page).getByRole("img", { name: /generated image/i });
		await expect(image).toBeVisible({ timeout: 15_000 });
		await expect(image).toHaveAttribute("src", /^data:image\/svg\+xml;base64,/);
		await expect(
			log(page).getByRole("button", { name: /reasoned in 5 steps/i }),
		).toBeVisible();

		// The conversation keeps its capabilities after a reload.
		await page.reload();
		await expect(
			page.getByRole("button", { name: /turn off image generation/i }),
		).toBeVisible({ timeout: 15_000 });

		// A text-only model cannot use them: the toggles are disabled.
		await page.getByRole("button", { name: /^model: mock fast/i }).click();
		await page
			.getByRole("dialog", { name: /choose a model/i })
			.getByRole("option", { name: /mock mini/i })
			.click();
		await expect(
			page.getByRole("button", { name: /turn off image generation/i }),
		).toHaveCount(0);
		await page.getByRole("button", { name: /^tools$/i }).click();
		await expect(
			page.getByRole("menuitemcheckbox", { name: /image generation/i }),
		).toHaveAttribute("data-disabled", "");
		await page.keyboard.press("Escape");

		// A new chat starts with the last choice.
		await newChatButton(page).click();
		await page.getByRole("button", { name: /^model: mock mini/i }).click();
		await page
			.getByRole("dialog", { name: /choose a model/i })
			.getByRole("option", { name: /mock fast/i })
			.click();
		await expect(
			page.getByRole("button", { name: /turn off image generation/i }),
		).toBeVisible();
	});

	test("a chat that cannot be loaded shows a calm error and loads on Try again", async ({
		page,
	}) => {
		await startChat(page, `Load me ${uid()}`);
		await replyDone(page);
		const errors: string[] = [];
		page.on("pageerror", (e) => errors.push(e.message));
		await page.route("**/api/rpc/chat/messages/list", (route) =>
			route.fulfill({ status: 500, body: "{}" }),
		);
		await page.reload();
		await expect(
			page.getByRole("alert").filter({ hasText: /could not be loaded/i }),
		).toBeVisible({ timeout: 15_000 });
		// No global error toast on top of it.
		await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
		await page.unroute("**/api/rpc/chat/messages/list");
		await page.getByRole("button", { name: /try again/i }).click();
		await expect(
			log(page)
				.getByText(/load me/i)
				.first(),
		).toBeVisible({
			timeout: 15_000,
		});
		await expect(
			page.getByRole("alert").filter({ hasText: /could not/i }),
		).toHaveCount(0);
		expect(errors).toEqual([]);
	});

	test("opening an existing chat from the search shows its messages without errors", async ({
		page,
	}) => {
		const first = `Existing ${uid()}`;
		await startChat(page, first);
		await replyDone(page);
		await newChatButton(page).click();
		await expect(page).not.toHaveURL(/[?&]c=/);
		await expect(
			page.getByRole("heading", { name: /how can i help/i }),
		).toBeVisible();
		await composer(page).fill(`Other ${uid()}`);
		await composer(page).press("Enter");
		await replyDone(page);
		await page.reload();
		await expect(composer(page)).toBeEnabled({ timeout: 15_000 });

		const consoleErrors: string[] = [];
		page.on("console", (m) => {
			if (m.type() === "error") consoleErrors.push(m.text());
		});
		await searchButton(page).click();
		const dialog = page.getByRole("dialog", { name: /search chats/i });
		await dialog.getByRole("combobox").fill(first);
		await expect(dialog.getByRole("option")).toHaveCount(2, {
			timeout: 15_000,
		});
		await dialog.getByRole("option", { name: first }).click();
		await expect(log(page).getByText(first).first()).toBeVisible({
			timeout: 15_000,
		});
		await replyDone(page);
		// Wait past the moment an error used to appear.
		await page.waitForTimeout(2_000);
		await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
		await expect(
			page.getByRole("alert").filter({ hasText: /went wrong|could not/i }),
		).toHaveCount(0);
		expect(consoleErrors).toEqual([]);
	});

	test("plan steps and an HTML artifact: code first, static preview, scripts only on Run", async ({
		page,
	}) => {
		await startChat(page, "Plan the launch of our new feature");
		await expect(log(page).getByText("Launch the new feature")).toBeVisible({
			timeout: 15_000,
		});
		await expect(log(page).getByText(/1\. write the spec/i)).toBeVisible();
		await expect(
			log(page).getByText(/4\. release and announce/i),
		).toBeVisible();
		await replyDone(page);

		await composer(page).fill("Build a landing page in HTML");
		await composer(page).press("Enter");
		await log(page)
			.getByRole("button", { name: /open artifact/i })
			.click({ timeout: 15_000 });
		const panel = page.getByRole("region", { name: /artifact: launch page/i });
		await expect(panel).toBeVisible();
		// The code view is the default: nothing model-written runs yet.
		await expect(panel.locator("pre").first()).toContainText(
			"<title>Launch page</title>",
		);
		await expect(panel.locator("iframe")).toHaveCount(0);

		await panel.getByRole("button", { name: /^preview$/i }).click();
		const frame = panel.locator("iframe");
		// Static preview: no scripts, and the page's meta refresh is gone.
		await expect(frame).toHaveAttribute("sandbox", "");
		const srcdoc = (await frame.getAttribute("srcdoc")) ?? "";
		expect(srcdoc).toContain("Content-Security-Policy");
		expect(srcdoc).not.toMatch(/http-equiv="?refresh/i);
		expect(srcdoc).not.toContain("<script");
		await frame
			.contentFrame()
			.getByRole("button", { name: /clicked 0 times/i })
			.click();
		await expect(
			frame.contentFrame().getByRole("button", { name: /clicked 0 times/i }),
		).toBeVisible();

		// Scripts run only after the explicit, warned action.
		await expect(
			panel.getByText(/can send data to other websites/i),
		).toBeVisible();
		await panel.getByRole("button", { name: /run scripts/i }).click();
		await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
		await frame
			.contentFrame()
			.getByRole("button", { name: /clicked 0 times/i })
			.click();
		await expect(
			frame.contentFrame().getByRole("button", { name: /clicked 1 times/i }),
		).toBeVisible();
		await panel.getByRole("button", { name: /close preview/i }).click();
		await expect(panel).toBeHidden();

		// Not remembered: opening it again starts in the code view, scripts off.
		await log(page)
			.getByRole("button", { name: /open artifact/i })
			.click();
		await expect(panel.locator("pre").first()).toBeVisible();
		await panel.getByRole("button", { name: /^preview$/i }).click();
		await expect(panel.locator("iframe")).toHaveAttribute("sandbox", "");
	});
});

test.describe("AI chat on a phone-width viewport", () => {
	test.use({ viewport: { width: 375, height: 800 } });

	test("the header buttons and the chat search work and the composer gets the full width", async ({
		page,
	}) => {
		await page.goto(ORG_CHAT);
		await expect(composer(page)).toBeVisible({ timeout: 15_000 });
		const box = await composer(page).boundingBox();
		expect(box?.width ?? 0).toBeGreaterThan(250);

		await searchButton(page).click();
		const dialog = page.getByRole("dialog", { name: /search chats/i });
		await expect(dialog).toBeVisible();
		await expect(
			dialog.getByRole("option", { name: /new chat/i }),
		).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
	});
});
