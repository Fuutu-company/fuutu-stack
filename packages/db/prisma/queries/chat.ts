import { db } from "../client";
import type { Prisma } from "../generated/client";

export type ChatConversationWithMessages = Awaited<
	ReturnType<typeof getConversation>
>;

export const createConversation = (
	userId: string,
	organizationId?: string | null,
	title?: string,
) =>
	db.chatConversation.create({
		data: {
			userId,
			organizationId: organizationId ?? null,
			title,
		},
	});

/** Title filter for the conversation search (case-insensitive contains). */
const titleFilter = (query?: string) =>
	query ? { title: { contains: query, mode: "insensitive" as const } } : {};

export const listConversations = (
	userId: string,
	organizationId?: string | null,
	opts: { take?: number; skip?: number; query?: string } = {},
) => {
	const { take = 50, skip = 0 } = opts;
	return db.chatConversation.findMany({
		where: {
			userId,
			organizationId: organizationId || null,
			...titleFilter(opts.query),
		},
		orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
		take,
		skip,
	});
};

export const countConversations = (
	userId: string,
	organizationId?: string | null,
	opts: { query?: string } = {},
) =>
	db.chatConversation.count({
		where: {
			userId,
			organizationId: organizationId || null,
			...titleFilter(opts.query),
		},
	});

export const getConversation = async (
	id: string,
	userId: string,
	opts: { take?: number } = {},
) => {
	const owned = await db.chatConversation.findFirst({
		where: { id, userId },
		include: {
			messages:
				opts.take === undefined
					? { orderBy: [{ createdAt: "asc" }, { id: "asc" }] }
					: // Newest N, descending — callers reverse back to
						// chronological order before use.
						{
							orderBy: [{ createdAt: "desc" }, { id: "asc" }],
							take: opts.take,
						},
		},
	});
	return owned;
};

/** The caller's conversation without messages — id + org scope, or null. */
export const getConversationScope = (id: string, userId: string) =>
	db.chatConversation.findFirst({
		where: { id, userId },
		select: { id: true, organizationId: true },
	});

export const deleteConversation = async (id: string, userId: string) => {
	const owned = await db.chatConversation.findFirst({
		where: { id, userId },
	});
	if (!owned) return null;
	return db.chatConversation.delete({ where: { id } });
};

export const addMessage = async (
	conversationId: string,
	userId: string,
	role: string,
	content: string,
) => {
	const owned = await db.chatConversation.findFirst({
		where: { id: conversationId, userId },
	});
	if (!owned) return null;
	return db
		.$transaction([
			db.chatMessage.create({
				data: { conversationId, role, content },
			}),
			db.chatConversation.update({
				where: { id: conversationId },
				data: { updatedAt: new Date() },
			}),
		])
		.then(([message]) => message);
};

export const listMessages = async (
	conversationId: string,
	userId: string,
	opts: { take?: number; skip?: number } = {},
) => {
	const owned = await db.chatConversation.findFirst({
		where: { id: conversationId, userId },
	});
	if (!owned) return null;
	const { take = 50, skip = 0 } = opts;
	return db.chatMessage.findMany({
		where: { conversationId },
		orderBy: [{ createdAt: "asc" }, { id: "asc" }],
		take,
		skip,
	});
};

export const countMessages = async (conversationId: string, userId: string) => {
	const owned = await db.chatConversation.findFirst({
		where: { id: conversationId, userId },
	});
	if (!owned) return null;
	return db.chatMessage.count({ where: { conversationId } });
};

export const updateConversationTitle = async (
	id: string,
	userId: string,
	title: string,
) => {
	const owned = await db.chatConversation.findFirst({
		where: { id, userId },
	});
	if (!owned) return null;
	return db.chatConversation.update({
		where: { id },
		data: { title },
	});
};

/** A chat message as the AI SDK chat stores it (`parts` = `UIMessage.parts`). */
export type ChatMessageInput = {
	id: string;
	role: "user" | "assistant";
	/** Plain text of the text parts. */
	content: string;
	parts: Prisma.InputJsonValue;
	metadata?: Prisma.InputJsonValue;
};

/**
 * Creates or updates a message of the caller's conversation by its id (a
 * continued assistant reply keeps its id) and touches the conversation.
 * Null when the conversation is not the caller's or the id belongs to a
 * message of another conversation.
 */
export const saveChatMessage = async (
	conversationId: string,
	userId: string,
	message: ChatMessageInput,
) => {
	const owned = await db.chatConversation.findFirst({
		where: { id: conversationId, userId },
		select: { id: true },
	});
	if (!owned) return null;
	return db.$transaction(async (tx) => {
		const existing = await tx.chatMessage.findUnique({
			where: { id: message.id },
			select: { conversationId: true },
		});
		if (existing && existing.conversationId !== conversationId) return null;
		const data = {
			role: message.role,
			content: message.content,
			parts: message.parts,
			metadata: message.metadata,
		};
		const saved = existing
			? await tx.chatMessage.update({ where: { id: message.id }, data })
			: await tx.chatMessage.create({
					data: { ...data, id: message.id, conversationId },
				});
		await tx.chatConversation.update({
			where: { id: conversationId },
			data: { updatedAt: new Date() },
		});
		return saved;
	});
};

/**
 * Deletes `messageId` and every later message of the caller's conversation
 * (edit and regenerate rewrite the tail). Returns the number deleted, 0
 * when the message is not in the conversation, null when the conversation
 * is not the caller's.
 */
export const deleteChatMessagesFrom = async (
	conversationId: string,
	userId: string,
	messageId: string,
) => {
	const owned = await db.chatConversation.findFirst({
		where: { id: conversationId, userId },
		select: { id: true },
	});
	if (!owned) return null;
	const ordered = await db.chatMessage.findMany({
		where: { conversationId },
		orderBy: [{ createdAt: "asc" }, { id: "asc" }],
		select: { id: true },
	});
	const from = ordered.findIndex((m) => m.id === messageId);
	if (from === -1) return 0;
	const ids = ordered.slice(from).map((m) => m.id);
	const { count } = await db.chatMessage.deleteMany({
		where: { conversationId, id: { in: ids } },
	});
	return count;
};

/**
 * Claims the caller's conversation for one reply (compare-and-set on
 * `replyStartedAt`): edit, regenerate, approvals and new messages of one
 * conversation never interleave. A lease older than `leaseMs` counts as
 * free (a crashed server). Returns the lease token, or null when the
 * conversation is busy or not the caller's.
 */
export const claimChatReply = async (
	conversationId: string,
	userId: string,
	leaseMs: number,
) => {
	const now = new Date();
	const { count } = await db.chatConversation.updateMany({
		where: {
			id: conversationId,
			userId,
			OR: [
				{ replyStartedAt: null },
				{ replyStartedAt: { lt: new Date(now.getTime() - leaseMs) } },
			],
		},
		data: { replyStartedAt: now },
	});
	return count === 1 ? now : null;
};

/** Ends the reply that holds `lease` (a newer claim is left alone). */
export const releaseChatReply = async (conversationId: string, lease: Date) => {
	await db.chatConversation.updateMany({
		where: { id: conversationId, replyStartedAt: lease },
		data: { replyStartedAt: null },
	});
};

/**
 * Replaces `fromMessageId` and every later message of the caller's
 * conversation with `messages` (in that order) in one transaction — edit
 * and regenerate rewrite the tail only once the new reply exists. Returns
 * the number of replaced messages, null when the conversation is not the
 * caller's.
 */
export const replaceChatTail = async (
	conversationId: string,
	userId: string,
	fromMessageId: string,
	messages: ChatMessageInput[],
) => {
	const owned = await db.chatConversation.findFirst({
		where: { id: conversationId, userId },
		select: { id: true },
	});
	if (!owned) return null;
	return db.$transaction(async (tx) => {
		const ordered = await tx.chatMessage.findMany({
			where: { conversationId },
			orderBy: [{ createdAt: "asc" }, { id: "asc" }],
			select: { id: true },
		});
		const from = ordered.findIndex((m) => m.id === fromMessageId);
		const ids = from === -1 ? [] : ordered.slice(from).map((m) => m.id);
		const { count } = await tx.chatMessage.deleteMany({
			where: { conversationId, id: { in: ids } },
		});
		// Explicit, increasing timestamps: messages written in one
		// transaction would otherwise share `createdAt` and sort by id.
		const base = Date.now();
		for (const [index, message] of messages.entries()) {
			await tx.chatMessage.create({
				data: {
					id: message.id,
					conversationId,
					role: message.role,
					content: message.content,
					parts: message.parts,
					metadata: message.metadata,
					createdAt: new Date(base + index),
				},
			});
		}
		await tx.chatConversation.update({
			where: { id: conversationId },
			data: { updatedAt: new Date() },
		});
		return count;
	});
};

/** The conversation a message id belongs to, or null if unused. */
export const getChatMessageConversationId = async (messageId: string) =>
	(
		await db.chatMessage.findUnique({
			where: { id: messageId },
			select: { conversationId: true },
		})
	)?.conversationId ?? null;
