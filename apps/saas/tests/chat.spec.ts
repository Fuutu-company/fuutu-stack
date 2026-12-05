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
 * "plan" shows plan steps, "html" an artifact — and by mode (web search →
 * sources, image → a generated image).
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
const chatTitle = (page: Page, title: string) =>
	page.getByRole("heading", { level: 2, name: title, exact: true });

/** Unique per call, also across parallel workers (Date.now() can collide). */
const uid = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/** The reply finished (its actions are shown). */
async function replyDone(page: Page) {
	await expect(
		page.getByRole("button", { name: /^regenerate$/i }).last(),
	).toBeVisible({ timeout: 15_000 });
}

async function openChatMenu(page: Page) {
	await page.getByRole("button", { name: /new chat or search chats/i }).click();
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
		await expect(chatTitle(page, text)).toBeVisible();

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
		await expect(chatTitle(page, title)).toHaveCount(0);

		await page.getByRole("button", { name: /^approve$/i }).click();
		await expect(
			log(page).getByText(/you approved this action/i),
		).toBeVisible();
		await expect(log(page).getByText(/the tool returned/i)).toBeVisible({
			timeout: 15_000,
		});
		await expect(chatTitle(page, title)).toBeVisible({ timeout: 15_000 });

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
		await expect(chatTitle(page, title)).toHaveCount(0);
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

		await openChatMenu(page);
		await page.getByRole("menuitem", { name: /^new chat/i }).click();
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
		await openChatMenu(page);
		await page.getByRole("menuitem", { name: /^new chat/i }).click();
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
		await expect(chatTitle(page, unique)).toBeVisible();
		// Regression: coming back to a new chat must not send its first
		// message again — the stored conversation is shown as it is.
		await replyDone(page);
		await page.waitForLoadState("networkidle");
		await expect(log(page).locator(".is-user")).toHaveCount(1);
		expect(sends).toBe(1);

		// Rename inline with F2.
		const renamed = `${unique} renamed`;
		await openChatMenu(page);
		await page.getByRole("menuitem", { name: /search chats/i }).click();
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
		await expect(chatTitle(page, renamed)).toBeVisible({ timeout: 15_000 });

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
		expect(body).toMatchObject({ model: "mock-reasoning", mode: "chat" });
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

	test("web search mode answers with sources and inline citations", async ({
		page,
	}) => {
		await page.goto(ORG_CHAT);
		await expect(composer(page)).toBeEnabled({ timeout: 15_000 });
		await page.getByRole("button", { name: /^mode$/i }).click();
		await page.getByRole("menuitemradio", { name: /web search/i }).click();
		await expect(
			page.getByRole("button", { name: /turn off web search/i }),
		).toBeVisible();
		const sent = page.waitForRequest("**/api/rpc/chat/messages/send");
		await page
			.getByRole("textbox", { name: /message the assistant/i })
			.fill("What is new in chat UIs?");
		await page
			.getByRole("textbox", { name: /message the assistant/i })
			.press("Enter");
		expect(JSON.parse((await sent).postData() ?? "{}").json).toMatchObject({
			mode: "search",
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

	test("image mode shows a generated image (inline data, no network)", async ({
		page,
	}) => {
		await page.goto(ORG_CHAT);
		await expect(composer(page)).toBeEnabled({ timeout: 15_000 });
		await page.getByRole("button", { name: /a calm lake at sunset/i }).click();
		const image = log(page).getByRole("img", { name: /generated image/i });
		await expect(image).toBeVisible({ timeout: 15_000 });
		await expect(image).toHaveAttribute("src", /^data:image\/svg\+xml;base64,/);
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

	test("the + menu and the chat search work and the composer gets the full width", async ({
		page,
	}) => {
		await page.goto(ORG_CHAT);
		await expect(composer(page)).toBeVisible({ timeout: 15_000 });
		const box = await composer(page).boundingBox();
		expect(box?.width ?? 0).toBeGreaterThan(250);

		await openChatMenu(page);
		await page.getByRole("menuitem", { name: /search chats/i }).click();
		const dialog = page.getByRole("dialog", { name: /search chats/i });
		await expect(dialog).toBeVisible();
		await expect(
			dialog.getByRole("option", { name: /new chat/i }),
		).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
	});
});
