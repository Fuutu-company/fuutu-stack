import { makeSession, makeUser } from "@fuutu/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";

/**
 * `chat.messages.send` through the real RPC handler with the real AI SDK
 * glue (`@fuutu/ai/chat`) and the scripted mock model — only the DB, the
 * provider resolver and auth are faked. Covers the wire format, history,
 * edit / regenerate / approve, attachments and credits (owner + reported
 * usage).
 */

const mocks = vi.hoisted(() => ({
	getConversation: vi.fn(),
	saveChatMessage: vi.fn(),
	deleteChatMessagesFrom: vi.fn(),
	updateConversationTitle: vi.fn(),
	resolveAIProvider: vi.fn(),
	getCreditBalance: vi.fn(),
	getActiveCreditPackages: vi.fn(),
	consumeCreditsTx: vi.fn(),
	getFullOrganization: vi.fn(),
	getActiveSubscriptionForUser: vi.fn(),
	getActiveSubscriptionForOrganization: vi.fn(),
	getActiveSubscriptionsForOwner: vi.fn(),
}));

vi.mock("@fuutu/ai", () => ({ resolveAIProvider: mocks.resolveAIProvider }));
vi.mock("@fuutu/db", () => ({
	getConversation: mocks.getConversation,
	saveChatMessage: mocks.saveChatMessage,
	deleteChatMessagesFrom: mocks.deleteChatMessagesFrom,
	updateConversationTitle: mocks.updateConversationTitle,
	getCreditBalance: mocks.getCreditBalance,
	getActiveCreditPackages: mocks.getActiveCreditPackages,
	consumeCreditsTx: mocks.consumeCreditsTx,
	getActiveSubscriptionForUser: mocks.getActiveSubscriptionForUser,
	getActiveSubscriptionForOrganization:
		mocks.getActiveSubscriptionForOrganization,
	getActiveSubscriptionsForOwner: mocks.getActiveSubscriptionsForOwner,
	verifyApiKeyWithOwner: vi.fn(),
}));
vi.mock("@fuutu/auth", () => ({
	auth: {
		api: {
			getSession: vi.fn(),
			getFullOrganization: mocks.getFullOrganization,
		},
	},
}));
vi.mock("../orpc/openapi-merge", () => ({
	getBetterAuthSpecPaths: vi.fn(async () => ({})),
	getBetterAuthSpecSchemas: vi.fn(async () => ({})),
}));
vi.mock("../orpc/router", async () => {
	const { sendMessageProcedure } = await import(
		"../modules/chat/messages/procedures/send"
	);
	return { router: { chat: { messages: { send: sendMessageProcedure } } } };
});

const { rpcHandler } = await import("../orpc/handler");
const { paymentsConfig } = await import("@fuutu/payments/config");
const { MockProvider } =
	await vi.importActual<typeof import("@fuutu/ai")>("@fuutu/ai");
const { aiConfig } = await import("@fuutu/ai/config");

let requestCount = 0;

/** A fresh client IP per request keeps the `aiChat` rate limit out of the way. */
async function send(json: unknown, userId = "user-1") {
	requestCount += 1;
	const context = makeSession<Context>(makeUser({ id: userId }));
	const { response } = await rpcHandler.handle(
		new Request("http://localhost/api/rpc/chat/messages/send", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-forwarded-for": `10.1.0.${requestCount}`,
			},
			body: JSON.stringify({ json }),
		}),
		{ prefix: "/api/rpc", context: { ...context } },
	);
	if (!response) throw new Error("no response");
	return response;
}

/** The UI message chunks of an oRPC event stream body. */
function chunks(body: string): Array<{ type: string; [k: string]: unknown }> {
	return body
		.split("\n\n")
		.filter((frame) => frame.startsWith("event: message"))
		.map((frame) => {
			const data = frame.split("\n").find((l) => l.startsWith("data: "));
			return JSON.parse(data?.slice(6) ?? "{}").json;
		});
}

const userMessage = (text: string, id = "client-msg-1") => ({
	id,
	role: "user",
	parts: [{ type: "text", text }],
});

/** Stored rows are returned newest first by `getConversation({ take })`. */
function conversation(
	rows: Array<{ id: string; role: string; parts: unknown[]; content?: string }>,
	extra: Partial<{ organizationId: string | null; title: string }> = {},
) {
	return {
		id: "c-1",
		organizationId: null,
		title: "Existing title",
		...extra,
		messages: [...rows]
			.reverse()
			.map((r) => ({ content: "", metadata: null, ...r })),
	};
}

const kitCreditsEnabled = paymentsConfig.creditsEnabled;

beforeEach(() => {
	vi.clearAllMocks();
	paymentsConfig.creditsEnabled = true;
	mocks.resolveAIProvider.mockReturnValue(new MockProvider());
	mocks.getConversation.mockResolvedValue(conversation([]));
	mocks.saveChatMessage.mockImplementation(async (_c, _u, m) => m);
	mocks.deleteChatMessagesFrom.mockResolvedValue(1);
	mocks.updateConversationTitle.mockResolvedValue({ title: "t" });
	mocks.getCreditBalance.mockResolvedValue({
		recurringGranted: 1_000_000,
		recurringConsumed: 0,
	});
	mocks.getActiveCreditPackages.mockResolvedValue([]);
	mocks.getActiveSubscriptionForUser.mockResolvedValue(null);
	mocks.getActiveSubscriptionForOrganization.mockResolvedValue(null);
	mocks.getActiveSubscriptionsForOwner.mockResolvedValue([]);
	mocks.consumeCreditsTx.mockResolvedValue({
		ok: true,
		consumed: 1,
		remaining: 1,
		source: "recurring",
	});
});

afterEach(() => {
	paymentsConfig.creditsEnabled = kitCreditsEnabled;
});

const savedAssistant = () =>
	mocks.saveChatMessage.mock.calls
		.map((call) => call[2])
		.find((m) => m.role === "assistant");

describe("chat.messages.send", () => {
	it("streams UI message chunks, saves both messages with parts and titles a new chat", async () => {
		mocks.getConversation.mockResolvedValue(
			conversation([], { title: "New conversation" }),
		);
		const response = await send({
			conversationId: "c-1",
			trigger: "submit",
			message: userMessage("Hello there"),
		});
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toContain("text/event-stream");
		const types = chunks(await response.text()).map((c) => c.type);
		expect(types).toEqual(
			expect.arrayContaining([
				"start",
				"reasoning-delta",
				"text-delta",
				"finish",
			]),
		);

		expect(mocks.saveChatMessage).toHaveBeenCalledWith("c-1", "user-1", {
			id: "client-msg-1",
			role: "user",
			content: "Hello there",
			parts: [{ type: "text", text: "Hello there" }],
		});
		const assistant = savedAssistant();
		expect(assistant.id).toMatch(/^msg-/);
		expect(assistant.content).toContain("Hello there");
		expect(assistant.parts.map((p: { type: string }) => p.type)).toContain(
			"reasoning",
		);
		expect(mocks.updateConversationTitle).toHaveBeenCalledWith(
			"c-1",
			"user-1",
			"Hello there",
		);
	});

	it("bills the user with the provider-reported usage, once per request", async () => {
		const response = await send({
			conversationId: "c-1",
			trigger: "submit",
			message: userMessage("Hi"),
		});
		await response.text();
		expect(mocks.consumeCreditsTx).toHaveBeenCalledTimes(1);
		const call = mocks.consumeCreditsTx.mock.calls[0]?.[0];
		expect(call).toMatchObject({
			userId: "user-1",
			organizationId: undefined,
			meterKey: "ai_tokens",
			reason: "chat.messages.send",
		});
		expect(call.idempotencyKey).toMatch(/^chat-turn:/);
		expect(call.amount).toBeGreaterThan(1);
	});

	it("bills an organization conversation to the organization", async () => {
		mocks.getConversation.mockResolvedValue(
			conversation([], { organizationId: "org-1" }),
		);
		mocks.getFullOrganization.mockResolvedValue({
			id: "org-1",
			members: [{ id: "member-1", userId: "user-1", role: "member" }],
		});
		const response = await send({
			conversationId: "c-1",
			trigger: "submit",
			message: userMessage("Hi"),
		});
		await response.text();
		expect(mocks.consumeCreditsTx).toHaveBeenCalledWith(
			expect.objectContaining({ userId: undefined, organizationId: "org-1" }),
		);
	});

	it("answers 402 before saving or calling the provider when credits are exhausted", async () => {
		mocks.getCreditBalance.mockResolvedValue({
			recurringGranted: 10,
			recurringConsumed: 10,
		});
		const response = await send({
			conversationId: "c-1",
			trigger: "submit",
			message: userMessage("Hi"),
		});
		expect(response.status).toBe(402);
		expect(mocks.saveChatMessage).not.toHaveBeenCalled();
		expect(mocks.resolveAIProvider).not.toHaveBeenCalled();
	});

	it("answers 404 for another user's conversation and writes nothing", async () => {
		mocks.getConversation.mockResolvedValue(null);
		const response = await send({
			conversationId: "c-foreign",
			trigger: "submit",
			message: userMessage("Hi"),
		});
		expect(response.status).toBe(404);
		expect(mocks.saveChatMessage).not.toHaveBeenCalled();
		expect(mocks.resolveAIProvider).not.toHaveBeenCalled();
	});

	it("edits a message: drops it and everything after, then answers the new text", async () => {
		mocks.getConversation.mockResolvedValue(
			conversation([
				{ id: "u1", role: "user", parts: [{ type: "text", text: "old" }] },
				{ id: "a1", role: "assistant", parts: [{ type: "text", text: "re" }] },
			]),
		);
		const response = await send({
			conversationId: "c-1",
			trigger: "submit",
			message: userMessage("new text", "u1"),
		});
		await response.text();
		expect(mocks.deleteChatMessagesFrom).toHaveBeenCalledWith(
			"c-1",
			"user-1",
			"u1",
		);
		expect(savedAssistant().content).toContain("new text");
	});

	it("regenerates the last reply", async () => {
		mocks.getConversation.mockResolvedValue(
			conversation([
				{ id: "u1", role: "user", parts: [{ type: "text", text: "again" }] },
				{ id: "a1", role: "assistant", parts: [{ type: "text", text: "re" }] },
			]),
		);
		const response = await send({
			conversationId: "c-1",
			trigger: "regenerate",
		});
		await response.text();
		expect(mocks.deleteChatMessagesFrom).toHaveBeenCalledWith(
			"c-1",
			"user-1",
			"a1",
		);
		expect(savedAssistant().content).toContain("again");
	});

	it("retries a reply that failed: answers the last user message without deleting it", async () => {
		mocks.getConversation.mockResolvedValue(
			conversation([
				{ id: "u1", role: "user", parts: [{ type: "text", text: "retry me" }] },
			]),
		);
		const response = await send({
			conversationId: "c-1",
			trigger: "regenerate",
		});
		expect(response.status).toBe(200);
		await response.text();
		expect(mocks.deleteChatMessagesFrom).not.toHaveBeenCalled();
		expect(savedAssistant().content).toContain("retry me");
	});

	it("rejects regenerate when there is no reply", async () => {
		const response = await send({
			conversationId: "c-1",
			trigger: "regenerate",
		});
		expect(response.status).toBe(400);
	});

	it("pauses a tool that needs approval, then runs it once approved", async () => {
		const first = await send({
			conversationId: "c-1",
			trigger: "submit",
			message: userMessage("rename to Roadmap"),
		});
		await first.text();
		const pending = savedAssistant();
		const toolPart = pending.parts.find(
			(p: { type: string }) => p.type === "tool-renameConversation",
		);
		expect(toolPart.state).toBe("approval-requested");
		expect(mocks.updateConversationTitle).not.toHaveBeenCalledWith(
			"c-1",
			"user-1",
			"Roadmap",
		);

		mocks.saveChatMessage.mockClear();
		mocks.getConversation.mockResolvedValue(
			conversation([
				{
					id: "client-msg-1",
					role: "user",
					parts: [{ type: "text", text: "rename to Roadmap" }],
				},
				pending,
			]),
		);
		const second = await send({
			conversationId: "c-1",
			trigger: "approve",
			approvals: [{ approvalId: toolPart.approval.id, approved: true }],
		});
		await second.text();
		expect(mocks.updateConversationTitle).toHaveBeenCalledWith(
			"c-1",
			"user-1",
			"Roadmap",
		);
		const continued = savedAssistant();
		expect(continued.id).toBe(pending.id);
		expect(
			continued.parts.find(
				(p: { type: string }) => p.type === "tool-renameConversation",
			).state,
		).toBe("output-available");
	});

	it("rejects an approval id that is not pending", async () => {
		mocks.getConversation.mockResolvedValue(
			conversation([
				{ id: "u1", role: "user", parts: [{ type: "text", text: "hi" }] },
				{ id: "a1", role: "assistant", parts: [{ type: "text", text: "re" }] },
			]),
		);
		const response = await send({
			conversationId: "c-1",
			trigger: "approve",
			approvals: [{ approvalId: "forged", approved: true }],
		});
		expect(response.status).toBe(400);
		expect(mocks.resolveAIProvider).not.toHaveBeenCalled();
	});

	it("rejects an attachment whose data does not match its declared type", async () => {
		const response = await send({
			conversationId: "c-1",
			trigger: "submit",
			message: {
				id: "m-file",
				role: "user",
				parts: [
					{ type: "text", text: "see file" },
					{
						type: "file",
						mediaType: "image/png",
						url: "data:text/html;base64,PGgxPmhpPC9oMT4=",
					},
				],
			},
		});
		expect(response.status).toBe(400);
		expect(mocks.saveChatMessage).not.toHaveBeenCalled();
	});

	it("rejects a model that is not offered", async () => {
		const response = await send({
			conversationId: "c-1",
			trigger: "submit",
			model: "someone/expensive-model",
			message: userMessage("Hi"),
		});
		expect(response.status).toBe(400);
	});

	it("drops stored tool parts of tools that no longer exist", async () => {
		mocks.getConversation.mockResolvedValue(
			conversation([
				{ id: "u1", role: "user", parts: [{ type: "text", text: "hi" }] },
				{
					id: "a1",
					role: "assistant",
					parts: [
						{
							type: "tool-removedTool",
							toolCallId: "c",
							state: "output-available",
							input: {},
							output: {},
						},
						{ type: "text", text: "ok" },
					],
				},
			]),
		);
		const response = await send({
			conversationId: "c-1",
			trigger: "submit",
			message: userMessage("next", "u2"),
		});
		expect(response.status).toBe(200);
		await response.text();
		expect(savedAssistant()).toBeDefined();
	});

	it("on a client disconnect stops the reply, saves the partial text and bills it", async () => {
		const response = await send({
			conversationId: "c-1",
			trigger: "submit",
			message: userMessage("please be slow"),
		});
		const reader = (response.body as ReadableStream<Uint8Array>).getReader();
		const decoder = new TextDecoder();
		let seen = "";
		while (!seen.includes("text-delta")) {
			const { value, done } = await reader.read();
			if (done) break;
			seen += decoder.decode(value);
		}
		await reader.cancel();

		await vi.waitFor(() => expect(savedAssistant()).toBeDefined(), {
			timeout: 3000,
		});
		expect(savedAssistant().content).toMatch(/^Paragraph/);
		expect(savedAssistant().content.length).toBeLessThan(200);
		await vi.waitFor(() =>
			expect(mocks.consumeCreditsTx).toHaveBeenCalledTimes(1),
		);
	});

	it("offers the configured default model", () => {
		expect(aiConfig.chatModels.length).toBeGreaterThan(0);
	});
});
