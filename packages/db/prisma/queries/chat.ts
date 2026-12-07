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

/** The caller's conversation scope without messages, or null. */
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

/** A chat message as the AI SDK stores it (`parts` = `UIMessage.parts`). */
export type ChatMessageInput = {
	id: string;
	role: "user" | "assistant";
	content: string;
	parts: Prisma.InputJsonValue;
	metadata?: Prisma.InputJsonValue;
};

/** Upserts by id (a continued reply keeps its id); null when the conversation or message id is not the caller's. */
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

/** Deletes `messageId` and every later message (edit, regenerate); null when the conversation is not the caller's. */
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
 * Compare-and-set lease on `replyStartedAt` so replies of one conversation never interleave.
 * A lease older than `leaseMs` counts as free (crashed server). Null when busy or not the caller's.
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

/** A newer claim is left alone. */
export const releaseChatReply = async (conversationId: string, lease: Date) => {
	await db.chatConversation.updateMany({
		where: { id: conversationId, replyStartedAt: lease },
		data: { replyStartedAt: null },
	});
};

/** Replaces the tail from `fromMessageId` in one transaction, so edit and regenerate apply only once the new reply exists. */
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
		// Explicit timestamps: rows in one transaction would otherwise share `createdAt`.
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
