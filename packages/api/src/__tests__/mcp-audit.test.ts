import {
	type AuditEvent,
	flushAuditLogs,
	resetAuditSinks,
	resetAuditWriterForTesting,
	setAuditSinks,
} from "@fuutu/logs";
import type { McpToolCall } from "@fuutu/mcp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auditToolCalls } from "../mcp/audit";

let written: AuditEvent[];

beforeEach(() => {
	written = [];
	setAuditSinks([
		{
			record: async (event) => {
				written.push(event);
			},
		},
	]);
});

afterEach(() => {
	resetAuditWriterForTesting();
	resetAuditSinks();
});

const call = (readOnly: boolean): McpToolCall =>
	({
		tool: {
			name: readOnly ? "list_projects" : "create_project",
			annotations: { readOnlyHint: readOnly },
		},
		input: { name: "secret" },
		principal: {
			kind: "user",
			via: "api-key",
			credentialId: "key_1",
			userId: "u1",
			organizationId: "org_1",
			orgRole: "owner",
			systemRole: null,
			scopes: [],
		},
		request: new Request("http://localhost/api/mcp"),
	}) as unknown as McpToolCall;

describe("auditToolCalls", () => {
	it("records a tool call with the credential as actor in the org's log, without its input", async () => {
		const result = await auditToolCalls()(call(false), async () => "done");
		expect(result).toBe("done");
		await flushAuditLogs();
		expect(written[0]).toMatchObject({
			eventId: "mcp.tool.called",
			organizationId: "org_1",
			scope: "org",
			userId: "u1",
			actorType: "api_key",
			actorId: "key_1",
			source: "mcp",
			outcome: "success",
			metadata: { tool: "create_project" },
		});
		expect(JSON.stringify(written[0])).not.toContain("secret");
	});

	it("skips successful read-only tools but records their failures", async () => {
		await auditToolCalls()(call(true), async () => "ok");
		await expect(
			auditToolCalls()(call(true), async () => {
				throw new Error("boom");
			}),
		).rejects.toThrow("boom");
		await flushAuditLogs();
		expect(written.map((e) => e.outcome)).toEqual(["failure"]);
	});

	it("runs the app's own wrapper around the tool", async () => {
		const appWrap = vi.fn((_call: McpToolCall, next: () => Promise<unknown>) =>
			next(),
		);
		await auditToolCalls(appWrap)(call(false), async () => "ok");
		expect(appWrap).toHaveBeenCalledOnce();
	});
});
