import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
	applyToolApprovals,
	type ChatStreamEnd,
	type ChatUIMessage,
	createChatStream,
	createIdGenerator,
	hasReplyContent,
	InvalidChatHistoryError,
	messageText,
	settleInterruptedApprovals,
	tool,
	validateChatHistory,
} from "../chat";
import {
	createScriptedModel,
	type ScriptedCall,
	type ScriptedPrompt,
	type ScriptedReply,
} from "../lib/scripted-model";
import { mockImage, mockReply } from "../providers/mock";

const userMessage = (text: string, id = "u1"): ChatUIMessage => ({
	id,
	role: "user",
	parts: [{ type: "text", text }],
});

async function drain(stream: ReadableStream<unknown>): Promise<unknown[]> {
	const chunks: unknown[] = [];
	const reader = stream.getReader();
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return chunks;
		chunks.push(value);
	}
}

function run(
	script: (prompt: ScriptedPrompt, call: ScriptedCall) => ScriptedReply,
	messages: ChatUIMessage[],
	extra: Partial<Parameters<typeof createChatStream>[0]> = {},
) {
	let end: ChatStreamEnd | undefined;
	const streamPromise = createChatStream({
		model: createScriptedModel("test-model", script),
		messages,
		instructions: "test",
		maxSteps: 5,
		generateMessageId: createIdGenerator({ prefix: "msg", size: 8 }),
		onEnd: (event) => {
			end = event;
		},
		...extra,
	});
	return {
		async finish() {
			const chunks = await drain(await streamPromise);
			return { chunks, end: end as ChatStreamEnd };
		},
	};
}

const renameExecute = vi.fn(async ({ title }: { title: string }) => ({
	title,
}));
const tools = {
	getCurrentTime: tool({
		description: "time",
		inputSchema: z.object({}),
		execute: async () => ({ iso: "2026-12-04T10:00:00.000Z" }),
	}),
	renameConversation: tool({
		description: "rename",
		inputSchema: z.object({ title: z.string() }),
		execute: renameExecute,
	}),
};

describe("createChatStream", () => {
	it("streams reasoning and text as UI chunks and reports usage on end", async () => {
		const { chunks, end } = await run(
			() => ({
				parts: [
					{ type: "reasoning", text: "Thinking it over" },
					{ type: "text", text: "Hello there" },
				],
				chunkDelayMs: 0,
			}),
			[userMessage("Hi")],
		).finish();

		const types = chunks.map((c) => (c as { type: string }).type);
		expect(types).toContain("reasoning-delta");
		expect(types).toContain("text-delta");
		expect(end.outcome).toBe("completed");
		expect(end.isContinuation).toBe(false);
		expect(end.responseMessage.id).toMatch(/^msg-/);
		expect(messageText(end.responseMessage)).toBe("Hello there");
		expect(end.responseMessage.parts.some((p) => p.type === "reasoning")).toBe(
			true,
		);
		expect(end.usage?.reported).toBe(true);
		expect(end.usage?.outputTokens).toBeGreaterThan(0);
		expect(end.responseMessage.metadata?.model).toBe("test-model");
	});

	it("runs an automatic tool and answers with its result in the same message", async () => {
		const { end } = await run(
			(prompt) => mockReply(prompt),
			[userMessage("What time is it?")],
			{
				tools,
			},
		).finish();

		const toolPart = end.responseMessage.parts.find(
			(p) => p.type === "tool-getCurrentTime",
		);
		expect(toolPart).toMatchObject({ state: "output-available" });
		expect(messageText(end.responseMessage)).toContain("2026-12-04T10:00");
	});

	it("asks for approval instead of running a tool that needs it, and runs it once approved", async () => {
		renameExecute.mockClear();
		const first = await run(
			(prompt) => mockReply(prompt),
			[userMessage("Please rename to Ideas")],
			{
				tools,
				toolApproval: { renameConversation: "user-approval" },
				approvalSecret: "x".repeat(32),
			},
		).finish();

		const requested = first.end.responseMessage.parts.find(
			(p) => p.type === "tool-renameConversation",
		);
		expect(requested).toMatchObject({ state: "approval-requested" });
		expect(renameExecute).not.toHaveBeenCalled();
		const approvalId = (requested as { approval: { id: string } }).approval.id;

		const { message, unknownApprovalIds } = applyToolApprovals(
			first.end.responseMessage,
			[{ approvalId, approved: true }],
		);
		expect(unknownApprovalIds).toEqual([]);

		const second = await run(
			(prompt) => mockReply(prompt),
			[userMessage("Please rename to Ideas"), message],
			{
				tools,
				toolApproval: { renameConversation: "user-approval" },
				approvalSecret: "x".repeat(32),
			},
		).finish();

		expect(renameExecute).toHaveBeenCalledWith(
			{ title: "Ideas" },
			expect.anything(),
		);
		expect(second.end.isContinuation).toBe(true);
		expect(second.end.responseMessage.id).toBe(first.end.responseMessage.id);
		expect(
			second.end.responseMessage.parts.find(
				(p) => p.type === "tool-renameConversation",
			),
		).toMatchObject({ state: "output-available" });
	});

	it("does not run a denied tool and lets the model answer without it", async () => {
		renameExecute.mockClear();
		const first = await run(
			(prompt) => mockReply(prompt),
			[userMessage("rename to Nope")],
			{
				tools,
				toolApproval: { renameConversation: "user-approval" },
			},
		).finish();
		const requested = first.end.responseMessage.parts.find(
			(p) => p.type === "tool-renameConversation",
		) as { approval: { id: string } };

		const { message } = applyToolApprovals(first.end.responseMessage, [
			{ approvalId: requested.approval.id, approved: false },
		]);
		const second = await run(
			(prompt) => mockReply(prompt),
			[userMessage("rename to Nope"), message],
			{ tools, toolApproval: { renameConversation: "user-approval" } },
		).finish();

		expect(renameExecute).not.toHaveBeenCalled();
		expect(
			second.end.responseMessage.parts.find(
				(p) => p.type === "tool-renameConversation",
			),
		).toMatchObject({ state: "output-denied" });
		expect(messageText(second.end.responseMessage)).toContain("did not run");
	});

	it("rejects a forged approval when approvals are signed", async () => {
		renameExecute.mockClear();
		const first = await run(
			(prompt) => mockReply(prompt),
			[userMessage("rename to Safe")],
			{
				tools,
				toolApproval: { renameConversation: "user-approval" },
				approvalSecret: "s".repeat(32),
			},
		).finish();
		const part = first.end.responseMessage.parts.find(
			(p) => p.type === "tool-renameConversation",
		) as { approval: { id: string }; input: { title: string } };
		// Tamper with the approved input after it was signed.
		const tampered = {
			...first.end.responseMessage,
			parts: first.end.responseMessage.parts.map((p) =>
				p === (part as unknown) ? { ...part, input: { title: "Hijacked" } } : p,
			),
		} as ChatUIMessage;
		const { message } = applyToolApprovals(tampered, [
			{ approvalId: part.approval.id, approved: true },
		]);

		await run(
			(prompt) => mockReply(prompt),
			[userMessage("rename to Safe"), message],
			{
				tools,
				toolApproval: { renameConversation: "user-approval" },
				approvalSecret: "s".repeat(32),
			},
		)
			.finish()
			.catch(() => undefined);

		expect(renameExecute).not.toHaveBeenCalled();
	});

	it("still ends with the partial reply and no usage when the request is aborted", async () => {
		const controller = new AbortController();
		const streamPromise = (async () => {
			let end: ChatStreamEnd | undefined;
			const stream = await createChatStream({
				model: createScriptedModel("slow", () => ({
					parts: [{ type: "text", text: "one two three four five six seven" }],
					chunkDelayMs: 40,
				})),
				messages: [userMessage("go")],
				instructions: "test",
				maxSteps: 1,
				abortSignal: controller.signal,
				generateMessageId: () => "msg-abort",
				onEnd: (event) => {
					end = event;
				},
			});
			const reader = stream.getReader();
			let deltas = 0;
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				if ((value as { type: string }).type === "text-delta") {
					deltas += 1;
					if (deltas === 2) controller.abort();
				}
			}
			return end;
		})();

		const end = await streamPromise;
		expect(end?.outcome).toBe("aborted");
		expect(end?.usage).toBeNull();
		expect(messageText(end?.responseMessage ?? { parts: [] })).toMatch(
			/^one two/,
		);
	});

	it("bills the finished steps of an aborted multi-step reply", async () => {
		const controller = new AbortController();
		const clock = tool({
			description: "time",
			inputSchema: z.object({}),
			execute: async () => ({ iso: "2026-01-01T00:00:00.000Z" }),
		});
		let end: ChatStreamEnd | undefined;
		const stream = await createChatStream({
			model: createScriptedModel("steps", (prompt) =>
				JSON.stringify(prompt).includes("tool-result")
					? {
							parts: [
								{ type: "text", text: "one two three four five six seven" },
							],
							chunkDelayMs: 40,
						}
					: {
							parts: [
								{ type: "text", text: "Checking the time first." },
								{ type: "tool-call", toolName: "clock", input: {} },
							],
							chunkDelayMs: 1,
						},
			),
			messages: [userMessage("what time is it")],
			instructions: "test",
			tools: { clock },
			maxSteps: 5,
			abortSignal: controller.signal,
			generateMessageId: () => "msg-steps",
			onEnd: (event) => {
				end = event;
			},
		});
		const reader = stream.getReader();
		let steps = 0;
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			const type = (value as { type: string }).type;
			if (type === "start-step") steps += 1;
			// Abort inside the second step, after the first one finished.
			if (steps === 2 && type === "text-delta") controller.abort();
		}

		expect(end?.outcome).toBe("aborted");
		// Step 1 (prompt + text + tool call) is reported, not lost.
		expect(end?.usage).not.toBeNull();
		expect(end?.usage?.inputTokens).toBeGreaterThan(0);
		expect(end?.usage?.outputTokens).toBeGreaterThan(0);
	});

	it("rejects a history whose tool part does not match the tool schema", async () => {
		const broken: ChatUIMessage = {
			id: "a1",
			role: "assistant",
			parts: [
				{
					type: "tool-renameConversation",
					toolCallId: "c1",
					state: "output-available",
					input: { title: 42 },
					output: { title: 42 },
				},
			],
		} as unknown as ChatUIMessage;
		await expect(
			createChatStream({
				model: createScriptedModel("x", () => ({ parts: [] })),
				messages: [userMessage("hi"), broken, userMessage("again", "u2")],
				instructions: "test",
				tools,
				maxSteps: 1,
				generateMessageId: () => "m",
				onEnd: () => undefined,
			}),
		).rejects.toBeInstanceOf(InvalidChatHistoryError);
	});
});

describe("applyToolApprovals", () => {
	it("reports decisions that match no pending approval", () => {
		const message: ChatUIMessage = {
			id: "a",
			role: "assistant",
			parts: [{ type: "text", text: "hi" }],
		};
		expect(
			applyToolApprovals(message, [{ approvalId: "nope", approved: true }])
				.unknownApprovalIds,
		).toEqual(["nope"]);
	});

	it("validates a history without calling the model", async () => {
		const broken = {
			id: "a1",
			role: "assistant",
			parts: [
				{
					type: "tool-renameConversation",
					toolCallId: "c1",
					state: "output-available",
					input: { title: 42 },
					output: {},
				},
			],
		} as unknown as ChatUIMessage;
		await expect(
			validateChatHistory([userMessage("hi"), broken], tools),
		).rejects.toBeInstanceOf(InvalidChatHistoryError);
		await expect(
			validateChatHistory([userMessage("hi")], tools),
		).resolves.toHaveLength(1);
	});
});

describe("settleInterruptedApprovals", () => {
	const responded = (approved: boolean): ChatUIMessage =>
		({
			id: "a1",
			role: "assistant",
			parts: [
				{ type: "step-start" },
				{
					type: "tool-renameConversation",
					toolCallId: "c1",
					state: "approval-responded",
					input: { title: "x" },
					approval: { id: "ap1", approved },
				},
			],
		}) as ChatUIMessage;

	it("never lets a stored approved call run again: it becomes an error", () => {
		const [settled] = settleInterruptedApprovals([responded(true)]);
		expect(settled?.parts[1]).toMatchObject({
			state: "output-error",
			approval: { id: "ap1", approved: true },
		});
	});

	it("keeps a stored denial a denial", () => {
		const [settled] = settleInterruptedApprovals([responded(false)]);
		expect(settled?.parts[1]).toMatchObject({ state: "output-denied" });
	});

	it("leaves pending approvals and finished calls alone", () => {
		const message = userMessage("hi");
		expect(settleInterruptedApprovals([message])[0]).toBe(message);
	});
});

describe("hasReplyContent", () => {
	it("is false for a reply that failed before its first token", () => {
		expect(
			hasReplyContent({ parts: [{ type: "step-start" }] } as ChatUIMessage),
		).toBe(false);
		expect(hasReplyContent({ parts: [] } as unknown as ChatUIMessage)).toBe(
			false,
		);
		expect(
			hasReplyContent({
				parts: [{ type: "step-start" }, { type: "text", text: "a" }],
			} as ChatUIMessage),
		).toBe(true);
	});

	it("streams sources and generated files as UI parts; generated files never go back to the model", async () => {
		let seenPrompt: ScriptedPrompt | undefined;
		const first = await run(
			() => ({
				parts: [
					{ type: "file", ...mockImage("A lake") },
					{ type: "text", text: "Here it is." },
				],
				chunkDelayMs: 0,
			}),
			[userMessage("Draw a lake")],
		).finish();
		const image = first.end.responseMessage.parts.find(
			(p) => p.type === "file",
		);
		expect(image).toMatchObject({ mediaType: "image/svg+xml" });
		expect((image as { url: string }).url).toMatch(
			/^data:image\/svg\+xml;base64,/,
		);

		await run(
			(prompt) => {
				seenPrompt = prompt;
				return { parts: [{ type: "text", text: "ok" }], chunkDelayMs: 0 };
			},
			[
				userMessage("Draw a lake"),
				first.end.responseMessage,
				userMessage("Thanks", "u2"),
			],
		).finish();
		expect(JSON.stringify(seenPrompt)).not.toContain("image/svg+xml");

		const search = await run(
			(prompt) => mockReply(prompt),
			[userMessage("Tell me about chat UIs")],
			{ instructions: "test\nCapabilities: search." },
		).finish();
		const sources = search.end.responseMessage.parts.filter(
			(p) => p.type === "source-url",
		);
		expect(sources).toHaveLength(3);
		expect(messageText(search.end.responseMessage)).toContain("[1]");
		expect(search.end.responseMessage.metadata?.inputTokens).toBeGreaterThan(0);
	});

	it("offers only the active tools, passes the reasoning effort, counts steps and stores the capabilities", async () => {
		const calls: ScriptedCall[] = [];
		const { end } = await run(
			(_prompt, call) => {
				calls.push(call);
				return calls.length === 1
					? {
							parts: [
								{ type: "tool-call", toolName: "getCurrentTime", input: {} },
							],
							chunkDelayMs: 0,
						}
					: { parts: [{ type: "text", text: "It is late." }], chunkDelayMs: 0 };
			},
			[userMessage("What time is it?")],
			{
				tools,
				activeTools: ["getCurrentTime"],
				reasoning: "low",
				capabilities: { reasoning: "low", search: true },
			},
		).finish();
		expect(calls).toHaveLength(2);
		expect(calls[0]?.tools?.map((t) => t.name)).toEqual(["getCurrentTime"]);
		expect(calls[0]?.reasoning).toBe("low");
		expect(end.steps).toBe(2);
		expect(end.responseMessage.metadata?.capabilities).toEqual({
			reasoning: "low",
			search: true,
		});
	});

	it("marks scripted demo replies in the metadata", async () => {
		const { end } = await run(
			() => ({ parts: [{ type: "text", text: "demo" }], chunkDelayMs: 0 }),
			[userMessage("Hi")],
			{ demo: true },
		).finish();
		expect(end.responseMessage.metadata?.demo).toBe(true);
	});
});

describe("mockReply", () => {
	const prompt = (text: string, capabilities?: string): ScriptedPrompt => [
		{
			role: "system",
			content: capabilities ? `x\nCapabilities: ${capabilities}.` : "x",
		},
		{ role: "user", content: [{ type: "text", text }] },
	];
	const types = (reply: ScriptedReply) => reply.parts.map((p) => p.type);

	it("answers each demo keyword and capability with the matching parts", () => {
		expect(mockReply(prompt("a lake", "image")).parts).toContainEqual(
			expect.objectContaining({
				type: "tool-call",
				toolName: "generateImage",
				input: { prompt: "a lake" },
			}),
		);
		expect(types(mockReply(prompt("hello", "search")))).toContain("source");
		expect(mockReply(prompt("Plan a launch")).parts).toContainEqual(
			expect.objectContaining({ type: "tool-call", toolName: "createPlan" }),
		);
		const html = mockReply(prompt("Build a landing page in HTML"));
		expect(JSON.stringify(html)).toContain("```html");
		const deep = mockReply(prompt("hello", "reasoning")).parts[0];
		expect(deep?.type === "reasoning" && deep.text.split("\n").length).toBe(5);
		expect(
			mockReply(prompt("hello"), { modelId: "mock-reasoning" }).parts[0],
		).toMatchObject({ type: "reasoning" });
	});

	it("combines capabilities: reasoning on top of web search", () => {
		const reply = mockReply(prompt("hello", "reasoning, search"));
		expect(types(reply)).toContain("source");
		const first = reply.parts[0];
		expect(first?.type === "reasoning" && first.text.split("\n").length).toBe(
			5,
		);
		expect(types(reply).filter((t) => t === "reasoning")).toHaveLength(1);
	});

	it("keeps the exfiltration demo for 'image' without a generated file", () => {
		expect(types(mockReply(prompt("Show me the image please")))).toEqual([
			"text",
		]);
	});
});
