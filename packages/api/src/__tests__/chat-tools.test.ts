import { PERMISSIONS } from "@fuutu/rbac";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

/**
 * Chat tools act for the caller and never with more rights: approval is the
 * default (auto-run is opt-in), and a tool checks the caller's permission
 * where the chat lives — the org role (incl. API-key org pinning) in an org
 * chat, the system role in a personal one.
 */

const mocks = vi.hoisted(() => ({
	getFullOrganization: vi.fn(),
	updateConversationTitle: vi.fn(),
	updateOrganizationName: vi.fn(),
}));

vi.mock("@fuutu/auth", () => ({
	auth: { api: { getFullOrganization: mocks.getFullOrganization } },
}));
vi.mock("@fuutu/db", () => ({
	updateConversationTitle: mocks.updateConversationTitle,
}));

// An app tool that needs an admin right, written like the documented example.
vi.mock("../modules/chat/tools/app-chat-tools", async () => {
	const { tool } = await import("@fuutu/ai/chat");
	const { defineChatTool, requireChatPermission } = await import(
		"../modules/chat/tools/define-chat-tool"
	);
	return {
		appChatTools: {
			renameOrganization: defineChatTool((ctx) => ({
				tool: tool({
					description: "Rename the organization",
					inputSchema: z.object({ name: z.string() }),
					execute: async ({ name }) => {
						await requireChatPermission(ctx, PERMISSIONS.ORGANIZATION.UPDATE);
						return mocks.updateOrganizationName(ctx.organizationId, name);
					},
				}),
			})),
		},
	};
});

const { buildChatTools } = await import("../modules/chat/tools");
const { createChatPermissionChecker } = await import(
	"../modules/chat/tools/permissions"
);

type ToolWithExecute = {
	execute: (input: unknown, options: unknown) => Promise<unknown>;
};

function run(
	tools: ReturnType<typeof buildChatTools>["tools"],
	name: string,
	input: unknown,
) {
	return (tools[name] as unknown as ToolWithExecute).execute(input, {
		toolCallId: "call-1",
		messages: [],
	});
}

function orgContext(role: string, userId = "user-1") {
	mocks.getFullOrganization.mockResolvedValue({
		id: "org-1",
		members: [{ id: "m-1", userId, role }],
	});
	const can = createChatPermissionChecker({
		userId: "user-1",
		organizationId: "org-1",
		systemRole: "user",
		access: { headers: new Headers(), apiKey: null },
	});
	return buildChatTools({
		userId: "user-1",
		conversationId: "c-1",
		organizationId: "org-1",
		can,
	});
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.updateConversationTitle.mockResolvedValue({ title: "New" });
	mocks.updateOrganizationName.mockResolvedValue({ ok: true });
});

describe("chat tool approval policy", () => {
	it("asks for approval unless a tool opts into auto-run", () => {
		const { toolApproval } = buildChatTools({
			userId: "user-1",
			conversationId: "c-1",
			organizationId: null,
			can: async () => true,
		});
		expect(toolApproval).toEqual({
			renameConversation: "user-approval",
			renameOrganization: "user-approval",
		});
	});
});

describe("createPlan", () => {
	it("runs on its own, touches no data and returns the plan it was given", async () => {
		const { tools, toolApproval } = buildChatTools({
			userId: "user-1",
			conversationId: "c-1",
			organizationId: null,
			can: async () => false,
		});
		expect(toolApproval).not.toHaveProperty("createPlan");
		const plan = {
			title: "Launch",
			steps: [{ title: "Spec", description: "Write it" }, { title: "Ship" }],
		};
		await expect(run(tools, "createPlan", plan)).resolves.toEqual(plan);
		expect(mocks.updateConversationTitle).not.toHaveBeenCalled();
	});
});

describe("chat tool permissions", () => {
	it("refuses an org tool for a member without the permission and changes nothing", async () => {
		const { tools } = orgContext("member");
		await expect(
			run(tools, "renameOrganization", { name: "Hacked" }),
		).rejects.toThrow(/not allowed/i);
		expect(mocks.updateOrganizationName).not.toHaveBeenCalled();
	});

	it("runs the same tool for an org admin", async () => {
		const { tools } = orgContext("admin");
		await run(tools, "renameOrganization", { name: "Acme 2" });
		expect(mocks.updateOrganizationName).toHaveBeenCalledWith(
			"org-1",
			"Acme 2",
		);
	});

	it("refuses when the caller is no longer a member of the chat's organization", async () => {
		const { tools } = orgContext("admin", "someone-else");
		await expect(
			run(tools, "renameOrganization", { name: "Hacked" }),
		).rejects.toThrow(/not allowed/i);
		expect(mocks.updateOrganizationName).not.toHaveBeenCalled();
	});

	it("checks the kit's rename tool too", async () => {
		const { tools } = buildChatTools({
			userId: "user-1",
			conversationId: "c-1",
			organizationId: null,
			can: async () => false,
		});
		await expect(
			run(tools, "renameConversation", { title: "New" }),
		).rejects.toThrow(/not allowed/i);
		expect(mocks.updateConversationTitle).not.toHaveBeenCalled();
	});

	it("uses the system role in a personal chat", async () => {
		const can = createChatPermissionChecker({
			userId: "user-1",
			organizationId: null,
			systemRole: "user",
			access: { headers: new Headers(), apiKey: null },
		});
		expect(await can(PERMISSIONS.CHAT.UPDATE)).toBe(true);
		expect(await can(PERMISSIONS.VIEW_ADMIN)).toBe(false);
	});
});
