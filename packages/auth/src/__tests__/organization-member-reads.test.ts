import { describe, expect, it, vi } from "vitest";
import { assertMemberReadAllowed } from "../hooks/organization-member-reads";

const ROLES: Record<string, string> = {
	"owner-1": "owner",
	"admin-1": "admin",
	"member-1": "member",
};

const session = (userId: string, activeOrganizationId: string | null = null) =>
	({ user: { id: userId }, session: { activeOrganizationId } }) as const;

function check(path: string, query: unknown, userId: string | null) {
	return assertMemberReadAllowed({
		path,
		query,
		getSession: async () => (userId ? session(userId, "org-1") : null),
		orgIdBySlug: vi.fn(async (slug: string) =>
			slug === "acme" ? "org-1" : null,
		),
		roleOf: vi.fn(async (organizationId: string, id: string) =>
			organizationId === "org-1" ? (ROLES[id] ?? null) : null,
		),
	});
}

describe("assertMemberReadAllowed", () => {
	it.each([{ organizationId: "org-1" }, { organizationSlug: "acme" }, {}])(
		"refuses the member list to a plain member (%o)",
		async (query) => {
			await expect(
				check("/organization/list-members", query, "member-1"),
			).rejects.toMatchObject({ statusCode: 403 });
		},
	);

	it.each(["owner-1", "admin-1"])(
		"lets %s list the members",
		async (userId) => {
			await expect(
				check(
					"/organization/list-members",
					{ organizationId: "org-1" },
					userId,
				),
			).resolves.toBeUndefined();
		},
	);

	it("refuses a plain member another member's role", async () => {
		await expect(
			check(
				"/organization/get-active-member-role",
				{ userId: "owner-1", organizationId: "org-1" },
				"member-1",
			),
		).rejects.toMatchObject({ statusCode: 403 });
	});

	it("keeps the caller's own role readable", async () => {
		await expect(
			check("/organization/get-active-member-role", {}, "member-1"),
		).resolves.toBeUndefined();
		await expect(
			check(
				"/organization/get-active-member-role",
				{ userId: "member-1" },
				"member-1",
			),
		).resolves.toBeUndefined();
	});

	it("leaves non-members, unknown orgs, other paths and no session to Better Auth", async () => {
		await expect(
			check(
				"/organization/list-members",
				{ organizationId: "org-2" },
				"member-1",
			),
		).resolves.toBeUndefined();
		await expect(
			check(
				"/organization/list-members",
				{ organizationSlug: "nope" },
				"member-1",
			),
		).resolves.toBeUndefined();
		await expect(
			check("/organization/list", {}, "member-1"),
		).resolves.toBeUndefined();
		await expect(
			check("/organization/list-members", {}, null),
		).resolves.toBeUndefined();
	});

	it.each([{ organizationId: "org-1" }, {}])(
		"refuses the invitation list to a plain member (%o)",
		async (query) => {
			await expect(
				check("/organization/list-invitations", query, "member-1"),
			).rejects.toMatchObject({ statusCode: 403 });
		},
	);

	it.each(["owner-1", "admin-1"])(
		"lets %s list the invitations",
		async (userId) => {
			await expect(
				check(
					"/organization/list-invitations",
					{ organizationId: "org-1" },
					userId,
				),
			).resolves.toBeUndefined();
		},
	);
});
