import { makeSession, makeUser } from "@fuutu/test-utils";
import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";

/**
 * Org billing is for those who manage the org: a plain member no longer
 * reads the org's plan, subscription or invoices (PAYMENT.VIEW left the
 * member tier). A member uses the app and never configures the org.
 */

vi.mock("@fuutu/db", () => ({
	getActiveSubscriptionForUser: vi.fn().mockResolvedValue(null),
	getActiveSubscriptionForOrganization: vi.fn().mockResolvedValue(null),
	getActiveSubscriptionsForOwner: vi.fn().mockResolvedValue([]),
	getOrganizationById: vi.fn(),
	listInvoicesByOrg: vi.fn().mockResolvedValue([]),
	listInvoicesByUser: vi.fn().mockResolvedValue([]),
	countInvoicesByOrg: vi.fn().mockResolvedValue(0),
	countInvoicesByUser: vi.fn().mockResolvedValue(0),
}));
vi.mock("@fuutu/ai", () => ({ resolveAIProvider: vi.fn() }));
vi.mock("@fuutu/auth", () => ({
	auth: { api: { getFullOrganization: vi.fn() } },
}));

const { auth } = await import("@fuutu/auth");
const db = await import("@fuutu/db");
const { subscriptionsRouter } = await import(
	"../modules/payments/subscriptions/router"
);
const { invoicesRouter } = await import("../modules/payments/invoices/router");

const context = makeSession<Context>(makeUser());
const ORG_ID = "org-1";
const orgWith = (role: string) => ({
	id: ORG_ID,
	name: "Acme",
	slug: "acme",
	members: [{ id: "m-1", userId: "user-1", role }],
	invitations: [],
});

beforeEach(() => {
	vi.clearAllMocks();
});

describe("org billing reads — member vs admin", () => {
	it("a member cannot read the org's active subscription", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWith("member") as never,
		);
		await expect(
			call(subscriptionsRouter.active, { organizationId: ORG_ID }, { context }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(db.getActiveSubscriptionForOrganization).not.toHaveBeenCalled();
	});

	it("a member cannot list the org's invoices", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWith("member") as never,
		);
		await expect(
			call(invoicesRouter.list, { organizationId: ORG_ID }, { context }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(db.listInvoicesByOrg).not.toHaveBeenCalled();
	});

	it("an admin lists the org's invoices", async () => {
		vi.mocked(auth.api.getFullOrganization).mockResolvedValue(
			orgWith("admin") as never,
		);
		await call(invoicesRouter.list, { organizationId: ORG_ID }, { context });
		expect(db.listInvoicesByOrg).toHaveBeenCalled();
	});
});
