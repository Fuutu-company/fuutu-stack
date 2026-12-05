import { makeSession, makeUser } from "@fuutu/test-utils";
import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";

/**
 * Forced organizations mode is org-only (QA N4): the app bills orgs, and
 * there is no personal chat. A personal conversation (no organizationId)
 * cannot be created or answered, and the stateless `ai.chat` never falls
 * back to the caller — FORBIDDEN with `data.reason: "organization_required"`
 * before anything is saved, sent to the provider or billed. Org
 * conversations and the "on" mode are unchanged.
 */

const mocks = vi.hoisted(() => ({
	organizationsMode: "forced" as "off" | "on" | "forced",
	createConversation: vi.fn(),
	getConversation: vi.fn(),
	addMessage: vi.fn(),
	claimChatReply: vi.fn(),
	releaseChatReply: vi.fn(),
	saveChatMessage: vi.fn(),
	getCreditBalance: vi.fn(),
	consumeCreditsTx: vi.fn(),
	resolveAIProvider: vi.fn(),
	getFullOrganization: vi.fn(),
}));

vi.mock("@fuutu/config", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@fuutu/config")>();
	return {
		...actual,
		config: {
			...actual.config,
			features: new Proxy(actual.config.features, {
				get: (target, prop, receiver) =>
					prop === "organizationsMode"
						? mocks.organizationsMode
						: Reflect.get(target, prop, receiver),
			}),
		},
	};
});
vi.mock("@fuutu/ai", async () => {
	const actual = await vi.importActual<typeof import("@fuutu/ai")>("@fuutu/ai");
	return {
		resolveAIProvider: mocks.resolveAIProvider,
		chatInstructionsFor: actual.chatInstructionsFor,
		resolveChatModel: actual.resolveChatModel,
	};
});
vi.mock("@fuutu/db", () => ({
	createConversation: mocks.createConversation,
	getConversation: mocks.getConversation,
	getConversationScope: async (id: string, userId: string) => {
		const found = await mocks.getConversation(id, userId);
		return found
			? { id: found.id, organizationId: found.organizationId }
			: null;
	},
	addMessage: mocks.addMessage,
	claimChatReply: mocks.claimChatReply,
	releaseChatReply: mocks.releaseChatReply,
	saveChatMessage: mocks.saveChatMessage,
	getCreditBalance: mocks.getCreditBalance,
	consumeCreditsTx: mocks.consumeCreditsTx,
}));
vi.mock("@fuutu/auth", () => ({
	auth: { api: { getFullOrganization: mocks.getFullOrganization } },
}));

const { createConversationProcedure } = await import(
	"../modules/chat/conversations/procedures/create"
);
const { streamMessageProcedure } = await import(
	"../modules/chat/messages/procedures/stream"
);
const { sendMessageProcedure } = await import(
	"../modules/chat/messages/procedures/send"
);
const { chat: aiChatProcedure } = await import("../modules/ai/procedures/chat");

const context = makeSession<Context>(makeUser({ id: "user-1" }));
const ORG_ID = "12345678-1234-1234-8123-123456789abc";
const ORGANIZATION_REQUIRED = {
	code: "FORBIDDEN",
	data: { reason: "organization_required" },
};

beforeEach(() => {
	vi.clearAllMocks();
	mocks.organizationsMode = "forced";
	mocks.createConversation.mockImplementation(
		async (userId: string, organizationId: string | null) => ({
			id: "c-new",
			userId,
			organizationId,
		}),
	);
	mocks.getConversation.mockResolvedValue({
		id: "c-own",
		organizationId: null,
		messages: [],
	});
	mocks.claimChatReply.mockResolvedValue(new Date());
	mocks.getFullOrganization.mockResolvedValue({
		id: ORG_ID,
		members: [{ id: "m-1", userId: "user-1", role: "member" }],
	});
});

describe("forced mode: chat.conversations.create", () => {
	it("rejects a personal conversation and creates nothing", async () => {
		await expect(
			call(createConversationProcedure, { title: "Mine" }, { context }),
		).rejects.toMatchObject(ORGANIZATION_REQUIRED);
		expect(mocks.createConversation).not.toHaveBeenCalled();
	});

	it("creates an org conversation", async () => {
		await expect(
			call(
				createConversationProcedure,
				{ organizationId: ORG_ID },
				{ context },
			),
		).resolves.toMatchObject({ organizationId: ORG_ID });
	});

	it('"on" mode keeps personal conversations', async () => {
		mocks.organizationsMode = "on";
		await expect(
			call(createConversationProcedure, {}, { context }),
		).resolves.toMatchObject({ organizationId: null });
	});
});

describe("forced mode: answering a personal conversation", () => {
	it("chat.messages.stream: no message saved, no provider call, no credits", async () => {
		await expect(
			call(
				streamMessageProcedure,
				{ conversationId: "c-own", content: "Hi" },
				{ context },
			),
		).rejects.toMatchObject(ORGANIZATION_REQUIRED);
		expect(mocks.addMessage).not.toHaveBeenCalled();
		expect(mocks.resolveAIProvider).not.toHaveBeenCalled();
		expect(mocks.getCreditBalance).not.toHaveBeenCalled();
		expect(mocks.consumeCreditsTx).not.toHaveBeenCalled();
	});

	it("chat.messages.send: no message saved, no provider call, the conversation freed", async () => {
		await expect(
			call(
				sendMessageProcedure,
				{
					conversationId: "c-own",
					trigger: "submit",
					message: {
						id: "msg-1",
						role: "user",
						parts: [{ type: "text", text: "Draw a cat" }],
					},
					capabilities: { image: true },
				},
				{ context },
			),
		).rejects.toMatchObject(ORGANIZATION_REQUIRED);
		expect(mocks.saveChatMessage).not.toHaveBeenCalled();
		expect(mocks.resolveAIProvider).not.toHaveBeenCalled();
		expect(mocks.getCreditBalance).not.toHaveBeenCalled();
		expect(mocks.releaseChatReply).toHaveBeenCalledWith(
			"c-own",
			expect.any(Date),
		);
	});
});

describe("forced mode: ai.chat (stateless)", () => {
	it("never falls back to the caller when no organization is given", async () => {
		await expect(
			call(
				aiChatProcedure,
				{ messages: [{ role: "user", content: "Hi" }] },
				{ context },
			),
		).rejects.toMatchObject(ORGANIZATION_REQUIRED);
		expect(mocks.resolveAIProvider).not.toHaveBeenCalled();
		expect(mocks.getCreditBalance).not.toHaveBeenCalled();
	});
});
