import { makeSession, makeUser } from "@fuutu/test-utils";
import { call, ORPCError } from "@orpc/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";
import { pinOrganizationsMode } from "./organizations-mode";

vi.mock("@fuutu/ai", () => ({
	resolveAIProvider: vi.fn(() => ({
		id: "noop",
		stream: vi.fn(
			async () =>
				new ReadableStream({
					start(controller) {
						controller.enqueue(new TextEncoder().encode("Hi"));
						controller.close();
					},
				}),
		),
		chat: vi.fn(),
	})),
}));

vi.mock("../orpc/org-access", () => ({
	requireOrgPermissionAccess: vi.fn(async () => ({ id: "org_1" })),
}));

vi.mock("../modules/ai/metering", async (importOriginal) => {
	const actual =
		await importOriginal<typeof import("../modules/ai/metering")>();
	return {
		...actual,
		assertAiCredits: vi.fn(async () => ({ allowOverage: false })),
		recordAiUsage: vi.fn(async () => undefined),
	};
});

const { paymentsConfig } = await import("@fuutu/payments/config");
const { requireOrgPermissionAccess } = await import("../orpc/org-access");
const { assertAiCredits, recordAiUsage } = await import(
	"../modules/ai/metering"
);
const { chat } = await import("../modules/ai/procedures/chat");

const user = makeUser({ id: "user_1" });
const messages = [{ role: "user" as const, content: "Hello" }];

function contextWith(opts: {
	activeOrganizationId?: string;
	apiKeyOrg?: string | null;
}): Context {
	const ctx = makeSession<Context>(user);
	const session = ctx.session as unknown as {
		session: Record<string, unknown>;
	};
	if (opts.activeOrganizationId) {
		session.session = {
			...session.session,
			activeOrganizationId: opts.activeOrganizationId,
		};
	}
	if (opts.apiKeyOrg !== undefined) {
		(ctx as { apiKey: unknown }).apiKey = {
			id: "key_1",
			organizationId: opts.apiKeyOrg,
		};
	}
	return ctx;
}

async function drain(iter: AsyncIterable<string>) {
	for await (const _ of iter) {
		// consume
	}
}

// Personal paths: pin "on" so an app in "forced" mode runs these too.
pinOrganizationsMode("on");

describe("ai.chat — who pays", () => {
	const original = paymentsConfig.billingAttachedTo;
	beforeEach(() => {
		vi.clearAllMocks();
	});
	afterEach(() => {
		paymentsConfig.billingAttachedTo = original;
	});

	it("organization billing: bills the session's active organization after an access check", async () => {
		paymentsConfig.billingAttachedTo = "organization";
		await drain(
			await call(
				chat,
				{ messages },
				{ context: contextWith({ activeOrganizationId: "org_1" }) },
			),
		);
		expect(requireOrgPermissionAccess).toHaveBeenCalledWith(
			"org_1",
			"user_1",
			expect.any(String),
			expect.anything(),
		);
		expect(assertAiCredits).toHaveBeenCalledWith(
			{ organizationId: "org_1" },
			expect.any(Number),
			"user_1",
		);
		expect(recordAiUsage).toHaveBeenCalledWith(
			{ organizationId: "org_1" },
			expect.objectContaining({ actorUserId: "user_1" }),
		);
	});

	it("organization billing: an explicit organizationId wins over the active one", async () => {
		paymentsConfig.billingAttachedTo = "organization";
		await drain(
			await call(
				chat,
				{ messages, organizationId: "org_2" },
				{ context: contextWith({ activeOrganizationId: "org_1" }) },
			),
		);
		expect(assertAiCredits).toHaveBeenCalledWith(
			{ organizationId: "org_2" },
			expect.any(Number),
			"user_1",
		);
	});

	it("organization billing: an org-scoped API key bills its organization", async () => {
		paymentsConfig.billingAttachedTo = "organization";
		// Org-scoped keys must name their org (protectedProcedure pinning).
		await drain(
			await call(
				chat,
				{ messages, organizationId: "org_key" },
				{ context: contextWith({ apiKeyOrg: "org_key" }) },
			),
		);
		expect(assertAiCredits).toHaveBeenCalledWith(
			{ organizationId: "org_key" },
			expect.any(Number),
			"user_1",
		);
	});

	it("organization billing: a non-member is rejected and nothing is billed", async () => {
		paymentsConfig.billingAttachedTo = "organization";
		vi.mocked(requireOrgPermissionAccess).mockRejectedValueOnce(
			new ORPCError("FORBIDDEN", { message: "Not a member" }),
		);
		await expect(
			call(
				chat,
				{ messages, organizationId: "org_other" },
				{ context: contextWith({}) },
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(assertAiCredits).not.toHaveBeenCalled();
	});

	it("organization billing without any organization: bills the caller", async () => {
		paymentsConfig.billingAttachedTo = "organization";
		await drain(await call(chat, { messages }, { context: contextWith({}) }));
		expect(assertAiCredits).toHaveBeenCalledWith(
			{ userId: "user_1" },
			expect.any(Number),
			"user_1",
		);
	});

	it("user billing: bills the caller and ignores the active organization", async () => {
		paymentsConfig.billingAttachedTo = "user";
		await drain(
			await call(
				chat,
				{ messages },
				{ context: contextWith({ activeOrganizationId: "org_1" }) },
			),
		);
		expect(requireOrgPermissionAccess).not.toHaveBeenCalled();
		expect(assertAiCredits).toHaveBeenCalledWith(
			{ userId: "user_1" },
			expect.any(Number),
			"user_1",
		);
	});

	it("user billing: rejects an organizationId", async () => {
		paymentsConfig.billingAttachedTo = "user";
		await expect(
			call(
				chat,
				{ messages, organizationId: "org_1" },
				{ context: contextWith({}) },
			),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
	});
});
