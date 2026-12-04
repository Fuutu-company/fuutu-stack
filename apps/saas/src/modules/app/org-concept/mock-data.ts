/**
 * Prototype data for the org-flows concept (`/design/org-concept`).
 * Nothing here talks to the API — delete this module with the prototype.
 */

export type MockPlan = "free" | "pro" | "enterprise";
export type MockRole = "owner" | "admin" | "member";

export type MockOrg = {
	id: string;
	name: string;
	slug: string;
	/** Object URL or null — the prototype never uploads. */
	logo: string | null;
	plan: MockPlan;
	role: MockRole;
	members: number;
	seats: number;
	creditsUsed: number;
	creditsTotal: number;
	apiKeys: number;
	renewsAt: string | null;
};

export type MockInvitation = {
	id: string;
	organizationName: string;
	invitedBy: string;
	role: MockRole;
};

export type MockActivity = {
	id: string;
	kind: "memberJoined" | "keyCreated" | "planChanged" | "roleChanged";
	actor: string;
	/** Key name, plan name or target user, depending on `kind`. */
	detail: string;
	minutesAgo: number;
};

export type MockMember = { id: string; name: string; role: MockRole };

export const MOCK_USER = {
	firstName: "Ada",
	emailVerified: true,
	twoFactor: false,
	passkey: false,
	sessions: 2,
	/** The user's own plan decides how many orgs they may create. */
	plan: "pro" as MockPlan,
	orgLimit: 3,
};

export const MOCK_ORGS: MockOrg[] = [
	{
		id: "org_acme",
		name: "Acme Robotics",
		slug: "acme-robotics",
		logo: null,
		plan: "pro",
		role: "owner",
		members: 8,
		seats: 50,
		creditsUsed: 41_200,
		creditsTotal: 100_000,
		apiKeys: 3,
		renewsAt: "2027-01-12",
	},
	{
		id: "org_side",
		name: "Side Project Club",
		slug: "side-project-club",
		logo: null,
		plan: "free",
		role: "member",
		members: 3,
		seats: 5,
		creditsUsed: 2_100,
		creditsTotal: 10_000,
		apiKeys: 0,
		renewsAt: null,
	},
];

export const MOCK_INVITATIONS: MockInvitation[] = [
	{
		id: "inv_1",
		organizationName: "Northwind Studio",
		invitedBy: "Grace Hopper",
		role: "admin",
	},
];

export const MOCK_MEMBERS: MockMember[] = [
	{ id: "u1", name: "Ada Lovelace", role: "owner" },
	{ id: "u2", name: "Grace Hopper", role: "admin" },
	{ id: "u3", name: "Alan Turing", role: "member" },
	{ id: "u4", name: "Katherine Johnson", role: "member" },
];

export const MOCK_ACTIVITY: MockActivity[] = [
	{
		id: "a1",
		kind: "memberJoined",
		actor: "Katherine Johnson",
		detail: "",
		minutesAgo: 12,
	},
	{
		id: "a2",
		kind: "keyCreated",
		actor: "Grace Hopper",
		detail: "CI deploy",
		minutesAgo: 190,
	},
	{
		id: "a3",
		kind: "roleChanged",
		actor: "Ada Lovelace",
		detail: "Grace Hopper",
		minutesAgo: 1_500,
	},
	{
		id: "a4",
		kind: "planChanged",
		actor: "Ada Lovelace",
		detail: "Pro",
		minutesAgo: 4_400,
	},
];

export function initials(name: string): string {
	return name
		.split(/\s+/)
		.filter(Boolean)
		.slice(0, 2)
		.map((part) => part[0]?.toUpperCase() ?? "")
		.join("");
}
