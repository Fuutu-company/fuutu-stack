import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "../../prisma/client";
import {
	claimChatReply,
	countConversations,
	createConversation,
	deleteChatMessagesFrom,
	getChatMessageConversationId,
	listConversations,
	releaseChatReply,
	replaceChatTail,
	saveChatMessage,
} from "../../prisma/queries/chat";

// process.env.RUN_DB_TESTS is a deliberate test-flag exception to the
// no-process.env rule.
describe.skipIf(!process.env.RUN_DB_TESTS)(
	"chat message queries (integration)",
	() => {
		let userId: string;
		let otherUserId: string;

		const newUser = () =>
			db.user.create({
				data: {
					id: `it_user_${randomUUID()}`,
					name: "Chat Test User",
					email: `it-${randomUUID()}@example.com`,
				},
			});

		beforeEach(async () => {
			userId = (await newUser()).id;
			otherUserId = (await newUser()).id;
		});

		afterEach(async () => {
			await db.user.deleteMany({
				where: { id: { in: [userId, otherUserId] } },
			});
		});

		const text = (id: string, role: "user" | "assistant", body: string) => ({
			id,
			role,
			content: body,
			parts: [{ type: "text", text: body }],
		});

		it("finds the user's conversations by title, case-insensitive", async () => {
			await createConversation(userId, null, "Trip to Lisbon");
			await createConversation(userId, null, "Budget 2027");
			await createConversation(otherUserId, null, "My trip notes");
			const found = await listConversations(userId, null, { query: "TRIP" });
			expect(found.map((c) => c.title)).toEqual(["Trip to Lisbon"]);
			expect(await countConversations(userId, null, { query: "trip" })).toBe(1);
			expect(await countConversations(userId, null)).toBe(2);
		});

		it("saves parts, updates a message by id and refuses another user's conversation", async () => {
			const conv = await createConversation(userId);
			const id = `msg_${randomUUID()}`;
			await saveChatMessage(conv.id, userId, text(id, "assistant", "draft"));
			const updated = await saveChatMessage(
				conv.id,
				userId,
				text(id, "assistant", "final"),
			);
			expect(updated?.content).toBe("final");
			expect(updated?.parts).toEqual([{ type: "text", text: "final" }]);
			expect(
				await db.chatMessage.count({ where: { conversationId: conv.id } }),
			).toBe(1);

			expect(
				await saveChatMessage(
					conv.id,
					otherUserId,
					text(`msg_${randomUUID()}`, "user", "x"),
				),
			).toBeNull();
		});

		it("refuses to overwrite a message id of another conversation", async () => {
			const a = await createConversation(userId);
			const b = await createConversation(userId);
			const id = `msg_${randomUUID()}`;
			await saveChatMessage(a.id, userId, text(id, "user", "in a"));
			expect(
				await saveChatMessage(b.id, userId, text(id, "user", "in b")),
			).toBeNull();
			expect(
				(await db.chatMessage.findUnique({ where: { id } }))?.content,
			).toBe("in a");
		});

		it("deletes a message and everything after it", async () => {
			const conv = await createConversation(userId);
			const ids = ["m1", "m2", "m3", "m4"].map((m) => `${m}_${randomUUID()}`);
			for (const [i, id] of ids.entries()) {
				await saveChatMessage(
					conv.id,
					userId,
					text(id, i % 2 ? "assistant" : "user", id),
				);
			}
			expect(
				await deleteChatMessagesFrom(conv.id, userId, ids[2] as string),
			).toBe(2);
			const left = await db.chatMessage.findMany({
				where: { conversationId: conv.id },
				orderBy: { createdAt: "asc" },
			});
			expect(left.map((m) => m.id)).toEqual(ids.slice(0, 2));
			expect(await deleteChatMessagesFrom(conv.id, userId, "missing")).toBe(0);
			expect(
				await deleteChatMessagesFrom(conv.id, otherUserId, ids[0] as string),
			).toBeNull();
		});

		it("lets one reply at a time claim a conversation", async () => {
			const conv = await createConversation(userId);
			const lease = 60_000;
			const [a, b] = await Promise.all([
				claimChatReply(conv.id, userId, lease),
				claimChatReply(conv.id, userId, lease),
			]);
			expect([a, b].filter(Boolean)).toHaveLength(1);
			const held = (a ?? b) as Date;

			expect(await claimChatReply(conv.id, otherUserId, lease)).toBeNull();
			// Someone else's lease is not released by a stale token.
			await releaseChatReply(conv.id, new Date(held.getTime() - 1));
			expect(await claimChatReply(conv.id, userId, lease)).toBeNull();

			await releaseChatReply(conv.id, held);
			expect(await claimChatReply(conv.id, userId, lease)).not.toBeNull();
		});

		it("treats an expired lease as free (a crashed reply)", async () => {
			const conv = await createConversation(userId);
			expect(await claimChatReply(conv.id, userId, 60_000)).not.toBeNull();
			expect(await claimChatReply(conv.id, userId, -1)).not.toBeNull();
		});

		it("replaces the tail from a message in one step, keeping the order", async () => {
			const conv = await createConversation(userId);
			const [u1, a1, u2, a2] = ["u1", "a1", "u2", "a2"].map(
				(m) => `${m}_${randomUUID()}`,
			) as [string, string, string, string];
			for (const [i, id] of [u1, a1, u2, a2].entries()) {
				await saveChatMessage(
					conv.id,
					userId,
					text(id, i % 2 ? "assistant" : "user", `old ${i}`),
				);
			}
			const a3 = `a3_${randomUUID()}`;
			expect(
				await replaceChatTail(conv.id, userId, u2, [
					text(u2, "user", "edited"),
					text(a3, "assistant", "new reply"),
				]),
			).toBe(2);
			const rows = await db.chatMessage.findMany({
				where: { conversationId: conv.id },
				orderBy: [{ createdAt: "asc" }, { id: "asc" }],
			});
			expect(rows.map((m) => [m.id, m.content])).toEqual([
				[u1, "old 0"],
				[a1, "old 1"],
				[u2, "edited"],
				[a3, "new reply"],
			]);
			expect(
				await replaceChatTail(conv.id, otherUserId, u1, [
					text(`x_${randomUUID()}`, "user", "x"),
				]),
			).toBeNull();
			expect(await getChatMessageConversationId(u1)).toBe(conv.id);
			expect(await getChatMessageConversationId("missing")).toBeNull();
		});
	},
);
