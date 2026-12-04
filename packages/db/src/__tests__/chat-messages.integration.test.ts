import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "../../prisma/client";
import {
	createConversation,
	deleteChatMessagesFrom,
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
	},
);
