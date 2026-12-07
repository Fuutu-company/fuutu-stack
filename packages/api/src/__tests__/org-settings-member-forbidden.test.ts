import { makeSession, makeUser } from "@fuutu/test-utils";
import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";

/**
 * Every org-settings procedure (members, invitations, billing, credits, API keys, webhooks,
 * audit log, org update/delete) answers a plain `member` with FORBIDDEN through RBAC permissions;
 * admins and owners pass. The real procedures run on stubs, so "allowed" means past the permission check.
 */

// Every @fuutu/db query: an async stub answering null.
vi.mock("@fuutu/db", () => {
	const stubs = new Map<string, ReturnType<typeof vi.fn>>();
	return new Proxy(
		{},
		{
			get: (_target, key) => {
				if (typeof key !== "string" || key === "then") return undefined;
				if (!stubs.has(key)) stubs.set(key, vi.fn().mockResolvedValue(null));
				return stubs.get(key);
			},
			has: () => true,
		},
	);
});
vi.mock("@fuutu/ai", () => ({ resolveAIProvider: vi.fn() }));
vi.mock("@fuutu/auth", () => ({
	auth: {
		api: new Proxy(
			{ getFullOrganization: vi.fn() },
			{
				get: (target, key) =>
					key in target
						? target[key as keyof typeof target]
						: vi.fn().mockResolvedValue({}),
			},
		),
	},
}));

const { auth } = await import("@fuutu/auth");
const db = (await import("@fuutu/db")) as unknown as Record<
	string,
	ReturnType<typeof vi.fn>
>;
const { router } = await import("../orpc/router");

const ORG_ID = "org-1";
const context = makeSession<Context>(makeUser());

function orgAs(role: string) {
	return {
		id: ORG_ID,
		name: "Acme",
		slug: "acme",
		createdAt: new Date("2024-01-01"),
		members: [
			{ id: "m-1", userId: "user-1", role },
			{ id: "m-2", userId: "user-2", role: "member" },
		],
		invitations: [],
	};
}

type Case = [name: string, run: () => Promise<unknown>, adminRole?: string];

/** A procedure by its router path; throws when the path is unknown. */
function procedure(path: string): never {
	let node: unknown = router;
	for (const key of path.split(".")) {
		node = (node as Record<string, unknown> | undefined)?.[key];
	}
	if (!node) throw new Error(`no procedure ${path}`);
	return node as never;
}

const run = (path: string, input: unknown) => () =>
	call(procedure(path), input as never, { context });

const CASES: Case[] = [
	// Organization
	[
		"organizations.update",
		run("organizations.update", { organizationId: ORG_ID, name: "New" }),
	],
	[
		"organizations.delete",
		run("organizations.delete", { organizationId: ORG_ID }),
		"owner",
	],
	// Members and invitations
	[
		"organizations.members.list",
		run("organizations.members.list", { organizationId: ORG_ID }),
	],
	[
		"organizations.members.invite",
		run("organizations.members.invite", {
			organizationId: ORG_ID,
			email: "new@fuutu.local",
			role: "member",
		}),
	],
	[
		"organizations.members.updateRole",
		run("organizations.members.updateRole", {
			organizationId: ORG_ID,
			memberId: "m-2",
			role: "admin",
		}),
	],
	[
		"organizations.members.remove",
		run("organizations.members.remove", {
			organizationId: ORG_ID,
			memberIdOrEmail: "m-2",
		}),
	],
	[
		"organizations.invitations.list",
		run("organizations.invitations.list", { organizationId: ORG_ID }),
	],
	[
		"organizations.invitations.revoke",
		run("organizations.invitations.revoke", { invitationId: "inv-1" }),
	],
	[
		"storage.upload.createPresigned (organization logo)",
		run("storage.upload.createPresigned", {
			bucket: "organization-logos",
			key: "logo.png",
			contentType: "image/png",
			contentLength: 100,
			organizationId: ORG_ID,
		}),
	],
	// Audit log
	[
		"organizations.auditLogs.list",
		run("organizations.auditLogs.list", { organizationId: ORG_ID }),
	],
	[
		"organizations.auditLogs.export",
		run("organizations.auditLogs.export", { organizationId: ORG_ID }),
	],
	// Billing
	[
		"payments.checkout.create",
		run("payments.checkout.create", { organizationId: ORG_ID, planId: "pro" }),
	],
	[
		"payments.portal.open",
		run("payments.portal.open", { organizationId: ORG_ID }),
	],
	[
		"payments.subscription.active",
		run("payments.subscription.active", { organizationId: ORG_ID }),
	],
	[
		"payments.subscription.status",
		run("payments.subscription.status", { organizationId: ORG_ID }),
	],
	[
		"payments.subscription.manual",
		run("payments.subscription.manual", { organizationId: ORG_ID }),
	],
	[
		"payments.invoices.list",
		run("payments.invoices.list", { organizationId: ORG_ID }),
	],
	[
		"payments.topupCheckout.create",
		run("payments.topupCheckout.create", {
			organizationId: ORG_ID,
			topupId: "ai_tokens_small",
		}),
	],
	// Credits
	["credits.balance", run("credits.balance", { organizationId: ORG_ID })],
	["credits.history", run("credits.history", { organizationId: ORG_ID })],
	["credits.packages", run("credits.packages", { organizationId: ORG_ID })],
	[
		"credits.members",
		run("credits.members", { organizationId: ORG_ID, meterKey: "ai_tokens" }),
	],
	[
		"credits.updateMember",
		run("credits.updateMember", {
			organizationId: ORG_ID,
			meterKey: "ai_tokens",
			userId: "user-2",
			cap: 10,
		}),
	],
	// API keys
	["apiKeys.list", run("apiKeys.list", { organizationId: ORG_ID })],
	[
		"apiKeys.create",
		run("apiKeys.create", { organizationId: ORG_ID, name: "CI", scopes: [] }),
	],
	// Webhooks
	["webhooks.list", run("webhooks.list", { organizationId: ORG_ID })],
	[
		"webhooks.create",
		run("webhooks.create", {
			organizationId: ORG_ID,
			url: "https://example.com/hook",
			events: ["member.invited"],
		}),
	],
];

beforeEach(() => {
	vi.clearAllMocks();
	db.getInvitationOrganizationId?.mockResolvedValue({ organizationId: ORG_ID });
});

/** "DENIED" for the RBAC answer; plan gates and limits are FORBIDDEN too, with their own message. */
async function outcome(runCase: () => Promise<unknown>): Promise<string> {
	try {
		await runCase();
		return "ok";
	} catch (err) {
		const { code, message } = err as { code?: string; message?: string };
		if (
			code === "FORBIDDEN" &&
			/insufficient permissions/i.test(message ?? "")
		) {
			return "DENIED";
		}
		// The feature gate (requireFeature): the app switched the module off.
		if (code === "NOT_FOUND" && message === "Not found") return "OFF";
		return code ?? "error";
	}
}

describe("org settings procedures — a member never configures the org", () => {
	it.each(CASES)(
		"%s: member → FORBIDDEN",
		async (_name, runCase, adminRole = "admin") => {
			vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
				orgAs("member") as never,
			);
			const result = await outcome(runCase);
			// A module the app ships off answers everyone alike, admins included.
			if (result === "OFF") {
				vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
					orgAs(adminRole) as never,
				);
				expect(await outcome(runCase)).toBe("OFF");
				return;
			}
			expect(result).toBe("DENIED");
		},
	);

	it.each(CASES)(
		"%s: admin/owner passes the permission check",
		async (_name, runCase, adminRole = "admin") => {
			vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
				orgAs(adminRole) as never,
			);
			expect(await outcome(runCase)).not.toBe("DENIED");
		},
	);
});
