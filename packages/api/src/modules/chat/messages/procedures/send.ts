import { createHmac, randomUUID } from "node:crypto";
import { chatInstructionsFor, resolveChatModel } from "@fuutu/ai";
import {
	applyToolApprovals,
	type ChatUIMessage,
	createChatStream,
	createIdGenerator,
	hasReplyContent,
	IMAGE_TOOL,
	InvalidChatHistoryError,
	messageText,
	settleInterruptedApprovals,
	validateChatHistory,
} from "@fuutu/ai/chat";
import { aiConfig } from "@fuutu/ai/config";
import {
	type ChatMessageInput,
	claimChatReply,
	getChatMessageConversationId,
	getConversation,
	getConversationScope,
	releaseChatReply,
	replaceChatTail,
	saveChatMessage,
	updateConversationTitle,
} from "@fuutu/db";
import { env } from "@fuutu/env/saas";
import { createLogger } from "@fuutu/logs";
import { PERMISSIONS } from "@fuutu/rbac";
import { eventIterator, ORPCError, streamToEventIterator } from "@orpc/server";
import { z } from "zod";
import { createRateLimitMiddleware } from "../../../../orpc/middleware/rate-limit";
import { requireOrganizationWhenForced } from "../../../../orpc/organization-required";
import {
	denyImpersonation,
	permissionProcedure,
} from "../../../../orpc/procedures";
import {
	type AiCreditOwner,
	assertAiCredits,
	estimateTokens,
	recordAiUsage,
} from "../../../ai/metering";
import { requireConversationOrgAccess } from "../../conversation-access";
import { fitHistory, messageChars, rowsToUIMessages } from "../../history";
import {
	buildChatTools,
	chatToolFactories,
	createChatPermissionChecker,
} from "../../tools";

const log = createLogger({ scope: "chat-send" });

/** Stored history window loaded per request (newest first from the DB). */
const HISTORY_TAKE = 100;
const DEFAULT_TITLE = "New conversation";
/** A reply holds its conversation at most this long (a crashed server frees it). */
const REPLY_LEASE_MS = 5 * 60_000;
/** How long a request waits for the previous reply to end (e.g. stop → edit). */
const REPLY_WAIT_MS = 3_000;
const REPLY_POLL_MS = 150;
const TITLE_CHARS = 60;

/** Client message ids (AI SDK `generateId`) and server ids (`msg-…`). */
const messageIdSchema = z
	.string()
	.regex(/^[A-Za-z0-9_-]{1,64}$/, "Invalid message id");

const dataUrlSchema = z
	.string()
	.max(Math.ceil((aiConfig.chatMaxAttachmentBytes * 4) / 3) + 100)
	.regex(/^data:[a-z]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+$/i, "Invalid file");

const userPartSchema = z.discriminatedUnion("type", [
	z.object({ type: z.literal("text"), text: z.string().min(1).max(10_000) }),
	z.object({
		type: z.literal("file"),
		mediaType: z.string().max(100),
		filename: z.string().max(255).optional(),
		url: dataUrlSchema,
	}),
]);

const baseSchema = z.object({
	conversationId: z.string().min(1),
	/** A model id from `aiConfig.chatModels`; default: the first one. */
	model: z.string().max(200).optional(),
	/**
	 * What the AI may use for this message (`aiConfig.chatCapabilities`,
	 * supported by the model); everything off when omitted.
	 */
	capabilities: z
		.object({
			/** Reasoning with this effort; omitted = off. */
			reasoning: z.enum(["low", "medium", "high"]).optional(),
			search: z.boolean().optional(),
			image: z.boolean().optional(),
		})
		.strict()
		.optional(),
});

/** Image-tool calls that produced an image. */
function countImages(message: ChatUIMessage | undefined): number {
	return (message?.parts ?? []).filter(
		(part) =>
			part.type === `tool-${IMAGE_TOOL}` &&
			"state" in part &&
			part.state === "output-available",
	).length;
}

const sendMessageSchema = z.discriminatedUnion("trigger", [
	baseSchema.extend({
		trigger: z.literal("submit"),
		/** The new user message; an existing id edits that message. */
		message: z.object({
			id: messageIdSchema,
			role: z.literal("user"),
			parts: z.array(userPartSchema).min(1).max(5),
		}),
	}),
	baseSchema.extend({
		trigger: z.literal("regenerate"),
		/** The assistant message to replace; default: the last one. */
		messageId: messageIdSchema.optional(),
	}),
	baseSchema.extend({
		trigger: z.literal("approve"),
		/** Decisions on the pending tool approvals of the last reply. */
		approvals: z
			.array(
				z.object({
					approvalId: z.string().min(1).max(200),
					approved: z.boolean(),
					reason: z.string().max(500).optional(),
				}),
			)
			.min(1)
			.max(20),
	}),
]);

export type SendMessageInput = z.infer<typeof sendMessageSchema>;

/** A UI message chunk (AI SDK UI message stream protocol). */
const uiMessageChunkSchema = z.looseObject({ type: z.string() });

/** HMAC key binding tool approvals to this deployment. */
function approvalSecret(): string {
	return createHmac("sha256", env.BETTER_AUTH_SECRET)
		.update("fuutu:chat-tool-approval")
		.digest("base64");
}

function badRequest(message: string): never {
	throw new ORPCError("BAD_REQUEST", { message });
}

/**
 * Claims the conversation for this reply — edits, regenerations, approvals
 * and new messages of one conversation never interleave. Waits briefly for
 * a reply that is just ending; NOT_FOUND for a conversation that is not
 * the caller's, CONFLICT while another reply is still being written.
 */
async function claimReply(conversationId: string, userId: string) {
	const deadline = Date.now() + REPLY_WAIT_MS;
	for (let attempt = 0; ; attempt++) {
		const lease = await claimChatReply(conversationId, userId, REPLY_LEASE_MS);
		if (lease) return lease;
		if (
			attempt === 0 &&
			!(await getConversationScope(conversationId, userId))
		) {
			throw new ORPCError("NOT_FOUND", { message: "Conversation not found" });
		}
		if (Date.now() >= deadline) {
			throw new ORPCError("CONFLICT", {
				message:
					"A reply is still being written in this conversation. Wait for it or stop it, then try again.",
				data: { reason: "reply-in-progress" },
			});
		}
		await new Promise((resolve) => setTimeout(resolve, REPLY_POLL_MS));
	}
}

/** Files are allowed by the model, typed as declared and within the cap. */
function assertAttachments(
	message: Extract<SendMessageInput, { trigger: "submit" }>["message"],
	allowed: boolean,
): void {
	for (const part of message.parts) {
		if (part.type !== "file") continue;
		if (!allowed) badRequest("This model does not accept attachments");
		const declared = part.url.slice(5, part.url.indexOf(";"));
		if (
			declared !== part.mediaType ||
			!aiConfig.chatAttachmentTypes.includes(part.mediaType)
		) {
			badRequest("Unsupported attachment type");
		}
		const base64 = part.url.slice(part.url.indexOf(",") + 1);
		if ((base64.length * 3) / 4 > aiConfig.chatMaxAttachmentBytes) {
			badRequest("Attachment too large");
		}
	}
}

export const sendMessageProcedure = permissionProcedure(PERMISSIONS.USE_AI)
	.use(denyImpersonation)
	.use(createRateLimitMiddleware({ endpoint: "aiChat" }))
	.route({
		method: "POST",
		path: "/chat/messages/send",
		tags: ["Chat"],
		summary: "Send a chat message",
		description:
			"Answers in a conversation with tools, reasoning, sources and attachments. `model` and `capabilities` (`reasoning` effort, `search`, `image` — combinable) must be offered by the server config and supported by the model. `trigger`: `submit` a user message (an existing message id edits it and replaces the later messages once the new reply exists), `regenerate` the last reply, or `approve` pending tool calls. History is loaded from the database. One reply per conversation at a time: 409 while another one is still being written. Event stream: one `message` event per AI SDK UI message chunk, then `done`. An org conversation requires current membership of the organization; forced organizations mode answers a personal conversation 403 (`data.reason: \"organization_required\"`). Billed on the `ai_tokens` credit meter (the conversation's organization, else the user) with the provider's reported usage plus flat credit surcharges (per web-search request, per generated image); 402 when the meter blocks.",
	})
	.input(sendMessageSchema)
	.output(eventIterator(uiMessageChunkSchema))
	.handler(async ({ input, context, signal }) => {
		const userId = context.user.id;
		const lease = await claimReply(input.conversationId, userId);
		let streaming = false;
		try {
			const stream = await startReply({ input, context, signal, lease });
			streaming = true;
			return streamToEventIterator(stream);
		} finally {
			// A streaming reply frees the conversation when it ends (onEnd).
			if (!streaming) await releaseChatReply(input.conversationId, lease);
		}
	});

type ReplyRequest = {
	input: SendMessageInput;
	context: Parameters<typeof requireConversationOrgAccess>[3] & {
		user: { id: string };
		role: Parameters<typeof createChatPermissionChecker>[0]["systemRole"];
	};
	signal: AbortSignal | undefined;
	lease: Date;
};

/**
 * Everything that can fail runs before the first write: access, model,
 * history, credits. Edit and regenerate replace the old tail only once the
 * new reply has content (onEnd), so a failing provider loses nothing.
 */
async function startReply({ input, context, signal, lease }: ReplyRequest) {
	const userId = context.user.id;
	const conversation = await getConversation(input.conversationId, userId, {
		take: HISTORY_TAKE,
	});
	if (!conversation) {
		throw new ORPCError("NOT_FOUND", { message: "Conversation not found" });
	}
	// Before anything is saved, sent to the provider or billed to the org.
	await requireConversationOrgAccess(
		conversation,
		userId,
		PERMISSIONS.CHAT.CREATE,
		context,
	);
	requireOrganizationWhenForced(conversation.organizationId);

	const resolved = resolveChatModel(input.model, input.capabilities ?? {});
	if (!resolved) badRequest("Unknown model or capability");
	const model = resolved.option;

	const { tools, toolApproval } = buildChatTools({
		userId,
		conversationId: conversation.id,
		organizationId: conversation.organizationId,
		can: createChatPermissionChecker({
			userId,
			organizationId: conversation.organizationId,
			systemRole: context.role,
			access: context,
		}),
	});
	const toolNames = new Set(Object.keys(chatToolFactories()));
	// A stored approved call whose reply was never saved must not run again.
	let history = settleInterruptedApprovals(
		rowsToUIMessages([...conversation.messages].reverse(), toolNames),
	);
	/** Message the stored tail is rewritten from (edit / regenerate). */
	let truncateFrom: string | undefined;

	if (input.trigger === "submit") {
		assertAttachments(input.message, model.attachments === true);
		const index = history.findIndex((m) => m.id === input.message.id);
		if (index !== -1) {
			if (history[index]?.role !== "user") badRequest("Not a user message");
			truncateFrom = input.message.id;
			history = history.slice(0, index);
		} else {
			const owner = await getChatMessageConversationId(input.message.id);
			if (owner === conversation.id) {
				badRequest(
					`Only the latest ${HISTORY_TAKE} messages of a conversation can be edited`,
				);
			}
			if (owner) badRequest("Message id already in use");
		}
		history.push(input.message as ChatUIMessage);
	} else if (input.trigger === "regenerate") {
		const last = history.at(-1);
		if (!input.messageId && last?.role === "user") {
			// Retry after a failed reply: answer the last message again.
		} else {
			const targetId =
				input.messageId ?? history.findLast((m) => m.role === "assistant")?.id;
			const index = history.findIndex((m) => m.id === targetId);
			if (index === -1 || history[index]?.role !== "assistant") {
				badRequest("Nothing to regenerate");
			}
			truncateFrom = targetId;
			history = history.slice(0, index);
		}
		if (history.at(-1)?.role !== "user") badRequest("Nothing to regenerate");
	} else {
		const last = history.at(-1);
		if (last?.role !== "assistant") badRequest("No pending approval");
		const applied = applyToolApprovals(last, input.approvals);
		if (applied.unknownApprovalIds.length > 0) {
			badRequest("Unknown approval");
		}
		history[history.length - 1] = applied.message;
	}

	const last = history.at(-1) as ChatUIMessage;
	if (messageChars(last) > aiConfig.maxPromptChars) {
		badRequest("Prompt too long");
	}
	const prompt = fitHistory(history, aiConfig.maxPromptChars);
	const owner: AiCreditOwner = conversation.organizationId
		? { organizationId: conversation.organizationId }
		: { userId };
	const promptTokens = estimateTokens(
		prompt.map((m) => JSON.stringify(m.parts)).join(""),
	);
	// At least one search request and one image when they are switched on;
	// the real count is billed when the reply ends.
	const spend = await assertAiCredits(
		owner,
		promptTokens +
			resolved.surcharge.searchPerRequest +
			resolved.surcharge.imagePerImage,
		userId,
	);
	const languageModel = resolved.languageModel();
	try {
		await validateChatHistory(prompt, tools);
	} catch (error) {
		if (error instanceof InvalidChatHistoryError) {
			log.error("Stored chat history is invalid", {
				err: error.cause,
				conversationId: conversation.id,
			});
			throw new ORPCError("CONFLICT", {
				message: "This conversation can no longer be continued",
				data: { reason: "invalid-history" },
			});
		}
		throw error;
	}

	// First writes. A new message is saved now (a failed reply can be
	// retried); an edited one replaces the old tail together with its reply.
	const userRow: ChatMessageInput | null =
		input.trigger === "submit"
			? {
					id: input.message.id,
					role: "user",
					content: messageText(last),
					parts: input.message.parts,
				}
			: null;
	if (userRow && !truncateFrom) {
		const saved = await saveChatMessage(conversation.id, userId, userRow);
		if (!saved) badRequest("Message id already in use");
		const firstText = messageText(last).replace(/\s+/g, " ").trim();
		if (conversation.title === DEFAULT_TITLE && firstText) {
			await updateConversationTitle(
				conversation.id,
				userId,
				firstText.length > TITLE_CHARS
					? `${firstText.slice(0, TITLE_CHARS - 1)}…`
					: firstText,
			);
		}
	}
	if (input.trigger === "approve") {
		// Claim the approvals: from now on they are answered, so a lost
		// final save can never make them run again (see settle… above).
		const saved = await saveChatMessage(conversation.id, userId, {
			id: last.id,
			role: "assistant",
			content: messageText(last),
			parts: JSON.parse(JSON.stringify(last.parts)),
			metadata: last.metadata ?? {},
		});
		if (!saved) badRequest("No pending approval");
	}

	const idempotencyKey = `chat-turn:${randomUUID()}`;
	// The image tool is offered only with image generation on; it stays in
	// `tools` so stored calls of it still validate.
	const activeTools = resolved.capabilities.image
		? undefined
		: Object.keys(tools).filter((name) => name !== IMAGE_TOOL);
	const imagesBefore = input.trigger === "approve" ? countImages(last) : 0;
	return createChatStream({
		model: languageModel,
		demo: resolved.demo,
		capabilities: resolved.capabilities,
		reasoning: resolved.reasoning,
		messages: prompt,
		instructions: chatInstructionsFor(resolved.capabilities),
		tools,
		activeTools,
		toolApproval,
		approvalSecret: approvalSecret(),
		maxSteps: aiConfig.chatMaxSteps,
		maxOutputTokens: aiConfig.maxOutputTokens,
		abortSignal: signal,
		generateMessageId: createIdGenerator({ prefix: "msg", size: 24 }),
		onEnd: async ({ responseMessage, usage, outcome, steps }) => {
			try {
				await saveReply({
					conversationId: conversation.id,
					userId,
					truncateFrom,
					userRow,
					responseMessage,
				});
				if (outcome === "failed") {
					log.warn("Chat reply failed", { conversationId: conversation.id });
				}
				await recordAiUsage(owner, {
					promptTokens,
					reply: JSON.stringify(responseMessage.parts),
					idempotencyKey,
					reason: "chat.messages.send",
					spend,
					actorUserId: userId,
					reportedTokens: usage
						? usage.inputTokens + usage.outputTokens
						: undefined,
					// Provider fees that are not tokens: one web search per
					// model request, one image per generated image.
					surcharge:
						resolved.surcharge.searchPerRequest * steps +
						resolved.surcharge.imagePerImage *
							Math.max(0, countImages(responseMessage) - imagesBefore),
				});
			} finally {
				await releaseChatReply(conversation.id, lease);
			}
		},
	});
}

/** Persists a finished (or stopped) reply; a reply without content changes nothing. */
async function saveReply(options: {
	conversationId: string;
	userId: string;
	truncateFrom: string | undefined;
	userRow: ChatMessageInput | null;
	responseMessage: ChatUIMessage;
}): Promise<void> {
	const { conversationId, userId, truncateFrom, userRow, responseMessage } =
		options;
	if (!hasReplyContent(responseMessage)) return;
	const assistantRow: ChatMessageInput = {
		id: responseMessage.id,
		role: "assistant",
		content: messageText(responseMessage),
		parts: JSON.parse(JSON.stringify(responseMessage.parts)),
		metadata: responseMessage.metadata ?? {},
	};
	try {
		if (truncateFrom) {
			await replaceChatTail(
				conversationId,
				userId,
				truncateFrom,
				userRow ? [userRow, assistantRow] : [assistantRow],
			);
		} else {
			await saveChatMessage(conversationId, userId, assistantRow);
		}
	} catch (err) {
		log.error("Failed to save assistant message", { err });
	}
}
