import { makeSession, makeUser } from "@fuutu/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";
import { pinOrganizationsMode } from "./organizations-mode";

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
	replaceChatTail: vi.fn(),
	claimChatReply: vi.fn(),
	releaseChatReply: vi.fn(),
	getChatMessageConversationId: vi.fn(),
	updateConversationTitle: vi.fn(),
	resolveAIProvider: vi.fn(),
	getCreditBalance: vi.fn(),
	getActiveCreditPackages: vi.fn(),
	consumeCreditsTx: vi.fn(),
	getFullOrganization: vi.fn(),
	getActiveSubscriptionForUser: vi.fn(),
	getActiveSubscriptionForOrganization: vi.fn(),
	getActiveSubscriptionsForOwner: vi.fn(),
	ensurePlanRecurringCreditsTx: vi.fn(),
	getOrganizationOwnerUserId: vi.fn(),
	grantRecurringCreditsTx: vi.fn(),
	getMemberLimits: vi.fn(),
	/** Overrides the resolved capability surcharges when set. */
	surcharge: undefined as
		| { searchPerRequest: number; imagePerImage: number }
		| undefined,
}));

// The real model/capability validation; the provider model comes from the mock.
vi.mock("@fuutu/ai", async () => {
	const actual = await vi.importActual<typeof import("@fuutu/ai")>("@fuutu/ai");
	return {
		resolveAIProvider: mocks.resolveAIProvider,
		chatInstructionsFor: actual.chatInstructionsFor,
		resolveChatModel: (...args: Parameters<typeof actual.resolveChatModel>) => {
			const resolved = actual.resolveChatModel(...args);
			return (
				resolved && {
					...resolved,
					surcharge: mocks.surcharge ?? resolved.surcharge,
					languageModel: () =>
						mocks.resolveAIProvider().languageModel(resolved.option.id),
				}
			);
		},
	};
});
vi.mock("@fuutu/db", () => ({
	getConversation: mocks.getConversation,
	saveChatMessage: mocks.saveChatMessage,
	deleteChatMessagesFrom: mocks.deleteChatMessagesFrom,
	replaceChatTail: mocks.replaceChatTail,
	claimChatReply: mocks.claimChatReply,
	releaseChatReply: mocks.releaseChatReply,
	getChatMessageConversationId: mocks.getChatMessageConversationId,
	getConversationScope: async (id: string, userId: string) => {
		const found = await mocks.getConversation(id, userId);
		return found
			? { id: found.id, organizationId: found.organizationId }
			: null;
	},
	updateConversationTitle: mocks.updateConversationTitle,
	getCreditBalance: mocks.getCreditBalance,
	getActiveCreditPackages: mocks.getActiveCreditPackages,
	consumeCreditsTx: mocks.consumeCreditsTx,
	getActiveSubscriptionForUser: mocks.getActiveSubscriptionForUser,
	getActiveSubscriptionForOrganization:
		mocks.getActiveSubscriptionForOrganization,
	getActiveSubscriptionsForOwner: mocks.getActiveSubscriptionsForOwner,
	// Lazy plan credits (`ensureCreditsBeforeConsume`) run before every
	// consume: the credit sync sees the same subscription mocks, and the
	// free plan's period is already granted.
	getCreditManagingSubscriptionsForOwner: async (
		owner: { userId: string } | { organizationId: string },
	) => {
		const sub =
			"organizationId" in owner
				? await mocks.getActiveSubscriptionForOrganization(owner.organizationId)
				: await mocks.getActiveSubscriptionForUser(owner.userId);
		return sub ? [sub] : [];
	},
	ensurePlanRecurringCreditsTx: mocks.ensurePlanRecurringCreditsTx,
	getOrganizationOwnerUserId: mocks.getOrganizationOwnerUserId,
	grantRecurringCreditsTx: mocks.grantRecurringCreditsTx,
	getMemberLimits: mocks.getMemberLimits,
	getActiveOneTimePlanPurchase: vi.fn().mockResolvedValue(null),
	verifyApiKeyWithOwner: vi.fn(),
}));
// An app that took CHAT.CREATE away from org members (custom policy).
vi.mock("@fuutu/rbac", async () => {
	const actual =
		await vi.importActual<typeof import("@fuutu/rbac")>("@fuutu/rbac");
	const ORG_POLICY = {
		...actual.ORG_POLICY,
		member: actual.ORG_POLICY.member.filter(
			(p) => p !== actual.PERMISSIONS.CHAT.CREATE,
		),
		// Roles inherit upwards — admins keep it explicitly.
		admin: [...actual.ORG_POLICY.admin, actual.PERMISSIONS.CHAT.CREATE],
	};
	const ac = new actual.OrgAccessControl(ORG_POLICY);
	return {
		...actual,
		ORG_POLICY,
		// The single org check (`orgCan`) reads the custom policy too.
		orgCan: (role: string | null | undefined, permission: string) =>
			!!role && actual.hasOrgPermission(ac, actual.toOrgRole(role), permission),
	};
});
vi.mock("@fuutu/auth", () => ({
	auth: {
		api: {
			getSession: vi.fn(),
			getFullOrganization: mocks.getFullOrganization,
		},
	},
}));
// The `aiChat` limit is per user and has its own tests (rate-limit.test.ts);
// here it would cut the many requests of one user short.
vi.mock("../orpc/middleware/rate-limit", async () => {
	const { os } = await import("@orpc/server");
	return {
		createRateLimitMiddleware: () => os.middleware(({ next }) => next()),
	};
});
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
const { MockProvider, createScriptedModel } =
	await vi.importActual<typeof import("@fuutu/ai")>("@fuutu/ai");
const { aiConfig } = await import("@fuutu/ai/config");

let requestCount = 0;

/** One RPC call of `chat.messages.send` as `userId`. */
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
	mocks.replaceChatTail.mockResolvedValue(1);
	mocks.getChatMessageConversationId.mockResolvedValue(null);
	// One reply per conversation at a time, like the DB lease.
	let lease: Date | null = null;
	mocks.claimChatReply.mockImplementation(async () => {
		if (lease) return null;
		lease = new Date();
		return lease;
	});
	mocks.releaseChatReply.mockImplementation(async (_c: string, held: Date) => {
		if (lease === held) lease = null;
	});
	mocks.updateConversationTitle.mockResolvedValue({ title: "t" });
	mocks.getCreditBalance.mockResolvedValue({
		recurringGranted: 1_000_000,
		recurringConsumed: 0,
	});
	mocks.getActiveCreditPackages.mockResolvedValue([]);
	mocks.getActiveSubscriptionForUser.mockResolvedValue(null);
	mocks.getActiveSubscriptionForOrganization.mockResolvedValue(null);
	mocks.getActiveSubscriptionsForOwner.mockResolvedValue([]);
	mocks.ensurePlanRecurringCreditsTx.mockResolvedValue("current");
	mocks.getOrganizationOwnerUserId.mockResolvedValue("u-owner");
	// An org member without a cap: no member limit.
	mocks.getMemberLimits.mockResolvedValue({
		consumed: 0,
		included: 0,
		recurringLimit: Number.POSITIVE_INFINITY,
		hardLimit: Number.POSITIVE_INFINITY,
	});
	mocks.consumeCreditsTx.mockResolvedValue({
		ok: true,
		consumed: 1,
		remaining: 1,
		source: "recurring",
	});
});

afterEach(() => {
	paymentsConfig.creditsEnabled = kitCreditsEnabled;
	mocks.surcharge = undefined;
});

/** The last saved assistant message (an approval is claimed, then continued). */
const savedAssistant = () =>
	mocks.saveChatMessage.mock.calls
		.map((call) => call[2])
		.findLast((m) => m.role === "assistant");

// Personal paths: pin "on" so an app in "forced" mode runs these too.
pinOrganizationsMode("on");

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
			// The sender, for the per-member usage (`CreditEvent.actorUserId`).
			actorUserId: "user-1",
		});
		expect(call.idempotencyKey).toMatch(/^chat-turn:/);
		expect(call.amount).toBeGreaterThan(1);
	});

	it("bills web search per model request and images per generated image on top of the tokens", async () => {
		const NONE = { searchPerRequest: 0, imagePerImage: 0 };
		const bill = async (
			capabilities: Record<string, unknown>,
			surcharge: typeof NONE,
		) => {
			mocks.consumeCreditsTx.mockClear();
			mocks.surcharge = surcharge;
			const response = await send({
				conversationId: "c-1",
				trigger: "submit",
				capabilities,
				message: userMessage("A lake at sunset"),
			});
			expect(response.status).toBe(200);
			await response.text();
			expect(mocks.consumeCreditsTx).toHaveBeenCalledTimes(1);
			return mocks.consumeCreditsTx.mock.calls[0]?.[0].amount as number;
		};
		// Web search: one model request → one search fee.
		const search = { search: true };
		expect(
			await bill(search, { searchPerRequest: 200, imagePerImage: 0 }),
		).toBe((await bill(search, NONE)) + 200);
		// Image: the tool call and the answer are two requests, one image.
		const image = { image: true };
		expect(await bill(image, { searchPerRequest: 0, imagePerImage: 400 })).toBe(
			(await bill(image, NONE)) + 400,
		);
	});

	it("answers 402 when the balance does not cover the surcharge", async () => {
		mocks.surcharge = { searchPerRequest: 200, imagePerImage: 0 };
		mocks.getCreditBalance.mockResolvedValue({
			recurringGranted: 150,
			recurringConsumed: 0,
		});
		const response = await send({
			conversationId: "c-1",
			trigger: "submit",
			capabilities: { search: true },
			message: userMessage("Hi"),
		});
		expect(response.status).toBe(402);
		expect(mocks.consumeCreditsTx).not.toHaveBeenCalled();
	});

	it("bills an organization conversation to the organization", async () => {
		mocks.getConversation.mockResolvedValue(
			conversation([], { organizationId: "org-1" }),
		);
		mocks.getFullOrganization.mockResolvedValue({
			id: "org-1",
			members: [{ id: "member-1", userId: "user-1", role: "admin" }],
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
		expect(mocks.deleteChatMessagesFrom).not.toHaveBeenCalled();
		expect(mocks.saveChatMessage).not.toHaveBeenCalled();
		const [conversationId, userId, from, messages] =
			mocks.replaceChatTail.mock.calls[0] ?? [];
		expect([conversationId, userId, from]).toEqual(["c-1", "user-1", "u1"]);
		expect(messages.map((m: { role: string }) => m.role)).toEqual([
			"user",
			"assistant",
		]);
		expect(messages[0]).toMatchObject({ id: "u1", content: "new text" });
		expect(messages[1].content).toContain("new text");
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
		expect(mocks.deleteChatMessagesFrom).not.toHaveBeenCalled();
		const [, , from, messages] = mocks.replaceChatTail.mock.calls[0] ?? [];
		expect(from).toBe("a1");
		expect(messages).toHaveLength(1);
		expect(messages[0].role).toBe("assistant");
		expect(messages[0].content).toContain("again");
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
		expect(mocks.replaceChatTail).not.toHaveBeenCalled();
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

	it("rejects unknown or unsupported capabilities and answers web search with sources", async () => {
		const unknown = await send({
			conversationId: "c-1",
			trigger: "submit",
			capabilities: { video: true },
			message: userMessage("Hi"),
		});
		expect(unknown.status).toBe(400);

		const noReasoning = aiConfig.chatModels.find((m) => m.reasoning !== true);
		if (noReasoning) {
			const unsupported = await send({
				conversationId: "c-1",
				trigger: "submit",
				model: noReasoning.id,
				capabilities: { reasoning: "high" },
				message: userMessage("Hi"),
			});
			expect(unsupported.status).toBe(400);
		}
		expect(mocks.saveChatMessage).not.toHaveBeenCalled();

		const response = await send({
			conversationId: "c-1",
			trigger: "submit",
			capabilities: { search: true },
			message: userMessage("What is new?"),
		});
		expect(response.status).toBe(200);
		const body = chunks(await response.text());
		expect(body.map((c) => c.type)).toContain("source-url");
		const start = body.find((c) => c.type === "start");
		expect(start?.messageMetadata).toMatchObject({
			capabilities: { search: true },
		});
	});

	it("offers the image tool only with image generation on, and stores the image", async () => {
		const offered: string[][] = [];
		mocks.resolveAIProvider.mockReturnValue({
			languageModel: () =>
				createScriptedModel("spy", (_prompt, call) => {
					offered.push((call.tools ?? []).map((t) => t.name));
					return { parts: [{ type: "text", text: "ok" }], chunkDelayMs: 0 };
				}),
		});
		for (const capabilities of [{}, { image: true }]) {
			const response = await send({
				conversationId: "c-1",
				trigger: "submit",
				capabilities,
				message: userMessage("Paint a lake", `m-${offered.length}`),
			});
			await response.text();
		}
		expect(offered[0]).not.toContain("generateImage");
		expect(offered[0]).toContain("getCurrentTime");
		expect(offered[1]).toContain("generateImage");

		mocks.resolveAIProvider.mockReturnValue(new MockProvider());
		mocks.saveChatMessage.mockClear();
		const response = await send({
			conversationId: "c-1",
			trigger: "submit",
			capabilities: { image: true },
			message: userMessage("Paint a lake", "m-image"),
		});
		await response.text();
		const tool = savedAssistant()?.parts.find(
			(p: { type: string }) => p.type === "tool-generateImage",
		);
		expect(tool).toMatchObject({ state: "output-available" });
		expect(tool.output.url).toMatch(/^data:image\/svg\+xml;base64,/);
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

/** A conversation backed by an in-memory message list (saves are visible to the next request). */
function useStoredConversation(
	initial: Array<{ id: string; role: string; parts: unknown[] }>,
) {
	const rows = initial.map((r) => ({ ...r }));
	mocks.getConversation.mockImplementation(async () => conversation(rows));
	mocks.saveChatMessage.mockImplementation(async (_c, _u, message) => {
		const index = rows.findIndex((r) => r.id === message.id);
		const row = { id: message.id, role: message.role, parts: message.parts };
		if (index === -1) rows.push(row);
		else rows[index] = row;
		return message;
	});
	return rows;
}

/** Runs a first turn that stops at the rename approval; returns its approval id. */
async function pendingRename(title: string) {
	const rows = useStoredConversation([]);
	const first = await send({
		conversationId: "c-1",
		trigger: "submit",
		message: userMessage(`rename to ${title}`),
	});
	await first.text();
	const pending = rows.find((r) => r.role === "assistant");
	const part = pending?.parts.find(
		(p) => (p as { type: string }).type === "tool-renameConversation",
	) as { state: string; approval: { id: string } };
	expect(part.state).toBe("approval-requested");
	return { rows, approvalId: part.approval.id };
}

const renamedTo = (title: string) =>
	mocks.updateConversationTitle.mock.calls.filter((c) => c[2] === title).length;

describe("chat.messages.send — one reply at a time", () => {
	it("runs an approved tool once when the approval is sent twice at the same time", async () => {
		const { approvalId } = await pendingRename("Roadmap");
		const approve = () =>
			send({
				conversationId: "c-1",
				trigger: "approve",
				approvals: [{ approvalId, approved: true }],
			}).then(async (r) => ({ status: r.status, body: await r.text() }));

		const results = await Promise.all([approve(), approve()]);
		expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
		expect(renamedTo("Roadmap")).toBe(1);
	});

	it("never runs an approved tool again when its reply could not be saved", async () => {
		const { rows, approvalId } = await pendingRename("Roadmap");
		const store = mocks.saveChatMessage.getMockImplementation();
		// The claim is stored, the final reply is not (DB down mid-reply).
		mocks.saveChatMessage
			.mockImplementationOnce(store as never)
			.mockRejectedValueOnce(new Error("db down"));
		const approved = await send({
			conversationId: "c-1",
			trigger: "approve",
			approvals: [{ approvalId, approved: true }],
		});
		await approved.text();
		expect(renamedTo("Roadmap")).toBe(1);

		const again = await send({
			conversationId: "c-1",
			trigger: "approve",
			approvals: [{ approvalId, approved: true }],
		});
		expect(again.status).toBe(400);

		const next = await send({
			conversationId: "c-1",
			trigger: "submit",
			message: userMessage("thanks", "u-next"),
		});
		expect(next.status).toBe(200);
		await next.text();
		expect(renamedTo("Roadmap")).toBe(1);
		expect(rows.some((r) => r.id === "u-next")).toBe(true);
	});

	it("answers 409 to a second message while a reply is still being written", async () => {
		const first = await send({
			conversationId: "c-1",
			trigger: "submit",
			message: userMessage("please be slow"),
		});
		const second = await send({
			conversationId: "c-1",
			trigger: "submit",
			message: userMessage("me too", "client-msg-2"),
		});
		expect(second.status).toBe(409);
		const error = await second.text();
		expect(error).toMatch(/still being written/);
		expect(error).toContain("reply-in-progress");
		expect(mocks.saveChatMessage).toHaveBeenCalledTimes(1);
		await (first.body as ReadableStream).cancel();
	}, 15_000);

	it("frees the conversation when a request fails before streaming", async () => {
		mocks.getCreditBalance.mockResolvedValue({
			recurringGranted: 10,
			recurringConsumed: 10,
		});
		const blocked = await send({
			conversationId: "c-1",
			trigger: "submit",
			message: userMessage("Hi"),
		});
		expect(blocked.status).toBe(402);
		expect(mocks.releaseChatReply).toHaveBeenCalledTimes(1);
	});
});

describe("chat.messages.send — edit and regenerate keep the old reply until the new one exists", () => {
	const stored = [
		{ id: "u1", role: "user", parts: [{ type: "text", text: "question" }] },
		{ id: "a1", role: "assistant", parts: [{ type: "text", text: "answer" }] },
	];
	const failingModel = () =>
		createScriptedModel("down", () => ({
			parts: [{ type: "error", message: "provider down" }],
		}));

	it("keeps the old messages when the provider fails before its first token", async () => {
		mocks.getConversation.mockResolvedValue(conversation(stored));
		mocks.resolveAIProvider.mockReturnValue({ languageModel: failingModel });
		for (const request of [
			{ trigger: "submit", message: userMessage("edited", "u1") },
			{ trigger: "regenerate" },
		]) {
			const response = await send({ conversationId: "c-1", ...request });
			await response.text();
		}
		expect(mocks.replaceChatTail).not.toHaveBeenCalled();
		expect(mocks.deleteChatMessagesFrom).not.toHaveBeenCalled();
		expect(mocks.saveChatMessage).not.toHaveBeenCalled();
	});

	it("writes nothing when the model cannot be resolved", async () => {
		mocks.getConversation.mockResolvedValue(conversation(stored));
		mocks.resolveAIProvider.mockImplementation(() => {
			throw new Error("AI_PROVIDER=openrouter requires AI_API_KEY");
		});
		const response = await send({
			conversationId: "c-1",
			trigger: "submit",
			message: userMessage("edited", "u1"),
		});
		expect(response.status).toBe(500);
		expect(mocks.replaceChatTail).not.toHaveBeenCalled();
		expect(mocks.saveChatMessage).not.toHaveBeenCalled();
		expect(mocks.consumeCreditsTx).not.toHaveBeenCalled();
	});

	it("writes nothing when the stored history is invalid", async () => {
		mocks.getConversation.mockResolvedValue(
			conversation([
				...stored,
				{
					id: "a2",
					role: "assistant",
					parts: [
						{
							type: "tool-renameConversation",
							toolCallId: "c",
							state: "output-available",
							input: { title: 42 },
							output: {},
						},
					],
				},
			]),
		);
		const response = await send({
			conversationId: "c-1",
			trigger: "submit",
			message: userMessage("next", "u9"),
		});
		expect(response.status).toBe(409);
		expect(mocks.saveChatMessage).not.toHaveBeenCalled();
		expect(mocks.updateConversationTitle).not.toHaveBeenCalled();
	});

	it("explains that a message outside the loaded history cannot be edited", async () => {
		mocks.getConversation.mockResolvedValue(conversation(stored));
		mocks.getChatMessageConversationId.mockResolvedValue("c-1");
		const response = await send({
			conversationId: "c-1",
			trigger: "submit",
			message: userMessage("edit an old one", "very-old"),
		});
		expect(response.status).toBe(400);
		expect(await response.text()).toMatch(/only the latest 100 messages/i);
		expect(mocks.saveChatMessage).not.toHaveBeenCalled();
	});
});

describe("chat.messages.send — organization access", () => {
	for (const [name, members] of [
		[
			"no longer a member",
			[{ id: "m-2", userId: "someone-else", role: "owner" }],
		],
		[
			"a member without CHAT.CREATE",
			[{ id: "m-1", userId: "user-1", role: "member" }],
		],
	] as const) {
		it(`answers 403 when the caller is ${name}; nothing saved, sent or billed`, async () => {
			mocks.getConversation.mockResolvedValue(
				conversation([], { organizationId: "org-1" }),
			);
			mocks.getFullOrganization.mockResolvedValue({ id: "org-1", members });
			const response = await send({
				conversationId: "c-1",
				trigger: "submit",
				message: userMessage("Hi"),
			});
			expect(response.status).toBe(403);
			expect(mocks.saveChatMessage).not.toHaveBeenCalled();
			expect(mocks.resolveAIProvider).not.toHaveBeenCalled();
			expect(mocks.consumeCreditsTx).not.toHaveBeenCalled();
			expect(mocks.releaseChatReply).toHaveBeenCalledTimes(1);
		});
	}
});
