import { makeSession, makeUser } from "@fuutu/test-utils";
import { describe, expect, it, vi } from "vitest";
import type { Context } from "../context";

// Regression: re-inviting an email with a pending invitation made Better
// Auth throw a 400 APIError that the invite procedure did not map — the
// RPC handler answered 500. Mount the real procedure behind the real RPC
// handler and check the typed refusal survives serialization.
vi.mock("../orpc/router", async () => {
	const { inviteMember } = await import(
		"../modules/organizations/members/procedures/invite"
	);
	return { router: { organizations: { members: { invite: inviteMember } } } };
});
vi.mock("../orpc/openapi-merge", () => ({
	getBetterAuthSpecPaths: vi.fn(async () => ({})),
}));
vi.mock("@fuutu/auth", () => ({
	auth: {
		api: {
			getFullOrganization: vi.fn().mockResolvedValue({
				id: "org-1",
				members: [{ userId: "user-1", role: "owner", id: "member-1" }],
			}),
			createInvitation: vi.fn().mockRejectedValue(
				Object.assign(
					new Error("User is already invited to this organization"),
					{
						name: "APIError",
						status: "BAD_REQUEST",
						statusCode: 400,
						body: {
							code: "USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION",
							message: "User is already invited to this organization",
						},
					},
				),
			),
		},
	},
}));
vi.mock("@fuutu/db", () => ({
	countOrganizationMembers: vi.fn().mockResolvedValue(0),
	getActiveSubscriptionForOrganization: vi.fn().mockResolvedValue(null),
	getActiveSubscriptionForUser: vi.fn().mockResolvedValue(null),
}));
vi.mock("@fuutu/ai", () => ({ resolveAIProvider: vi.fn() }));

const { rpcHandler } = await import("../orpc/handler");

describe("invitation refusal over the RPC wire", () => {
	it("re-inviting a pending email arrives as HTTP 409 CONFLICT, not 500", async () => {
		const context = makeSession<Context>(makeUser());
		const { response } = await rpcHandler.handle(
			new Request("http://localhost/api/rpc/organizations/members/invite", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					json: {
						organizationId: "org-1",
						email: "pending@fuutu.local",
						role: "member",
					},
				}),
			}),
			{ prefix: "/api/rpc", context },
		);

		expect(response?.status).toBe(409);
		const body = (await response?.json()) as { json: unknown };
		expect(body.json).toMatchObject({
			code: "CONFLICT",
			status: 409,
			data: { reason: "already_invited" },
		});
	});

	// The members page maps this shape (BAD_REQUEST, data.issues on
	// `email`) to "Enter a valid email address" — pin it.
	it("an email without a dotted TLD arrives as 400 with an issue on `email`", async () => {
		const context = makeSession<Context>(makeUser());
		const { response } = await rpcHandler.handle(
			new Request("http://localhost/api/rpc/organizations/members/invite", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					json: {
						organizationId: "org-1",
						email: "neu@test",
						role: "member",
					},
				}),
			}),
			{ prefix: "/api/rpc", context },
		);

		expect(response?.status).toBe(400);
		const body = (await response?.json()) as { json: unknown };
		expect(body.json).toMatchObject({
			code: "BAD_REQUEST",
			data: { issues: [expect.objectContaining({ path: ["email"] })] },
		});
	});
});
