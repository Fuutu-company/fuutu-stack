import { describe, expect, it } from "vitest";
import { hideOtherMembersFromNonManagers } from "../hooks/organization-invitations";

const PATH = "/organization/get-full-organization";
const org = {
	id: "org-1",
	name: "Acme",
	members: [
		{ userId: "owner-1", role: "owner" },
		{ userId: "admin-1", role: "admin" },
		{ userId: "member-1", role: "member" },
		{ userId: "member-2", role: "member" },
	],
	invitations: [],
};

describe("hideOtherMembersFromNonManagers", () => {
	it("leaves a plain member only their own entry", () => {
		const result = hideOtherMembersFromNonManagers({
			path: PATH,
			returned: org,
			userId: "member-1",
		});
		expect(result?.members).toEqual([{ userId: "member-1", role: "member" }]);
		expect(result?.name).toBe("Acme");
	});

	it.each(["owner-1", "admin-1"])(
		"keeps every member for those who see the members section (%s)",
		(userId) => {
			expect(
				hideOtherMembersFromNonManagers({ path: PATH, returned: org, userId }),
			).toBeNull();
		},
	);

	it("a caller outside the members list gets no members", () => {
		expect(
			hideOtherMembersFromNonManagers({
				path: PATH,
				returned: org,
				userId: "stranger",
			})?.members,
		).toEqual([]);
	});

	it("leaves other paths and session-less calls unchanged", () => {
		expect(
			hideOtherMembersFromNonManagers({
				path: "/organization/list",
				returned: org,
				userId: "member-1",
			}),
		).toBeNull();
		expect(
			hideOtherMembersFromNonManagers({
				path: PATH,
				returned: org,
				userId: undefined,
			}),
		).toBeNull();
	});
});
