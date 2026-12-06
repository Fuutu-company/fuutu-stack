import { makeSession, makeUser } from "@fuutu/test-utils";
import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "../context";
import { creditsRouter } from "../modules/credits/router";

/**
 * credits.history — credits support granted or took back by hand show
 * their category and the note for the customer, never the admin's id.
 */

vi.mock("@fuutu/db", () => ({
	getCreditEventsForMeter: vi.fn(),
	getCreditEventsForOrganization: vi.fn(),
	getCreditEventsForUser: vi.fn(),
	getCreditPackageLabels: vi.fn(),
	PLAN_GRANT_SOURCE: "plan_grant",
	SUBSCRIPTION_GRANT_REASON: "subscription_grant",
	TOPUP_PURCHASE_REASON: "topup_purchase",
}));
vi.mock("@fuutu/auth", () => ({
	auth: { api: { getFullOrganization: vi.fn() } },
}));

const db = await import("@fuutu/db");
(await import("@fuutu/payments/config")).paymentsConfig.creditsEnabled = true;

const context = makeSession<Context>(makeUser());

const event = (extra: Record<string, unknown>) => ({
	id: "evt",
	userId: "user-1",
	organizationId: null,
	meterKey: "ai_tokens",
	amount: 100,
	source: "admin_grant",
	packageId: null,
	reason: "plan_renewal",
	metadata: null,
	actorUserId: null,
	createdAt: new Date("2026-12-01T00:00:00Z"),
	...extra,
});

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(db.getCreditPackageLabels).mockResolvedValue([
		{ id: "pkg-1", category: "goodwill", customerNote: "Sorry for the outage" },
	] as never);
});

describe("credits.history — manual grants", () => {
	it("labels a manual grant and its revoke, and hides who granted it", async () => {
		vi.mocked(db.getCreditEventsForUser).mockResolvedValue([
			event({
				id: "grant",
				packageId: "pkg-1",
				reason: "manual_grant",
				metadata: { grantedById: "admin-1" },
			}),
			event({
				id: "revoke",
				amount: -60,
				source: "reset",
				packageId: "pkg-1",
				reason: "manual_revoke",
				metadata: { revokedById: "admin-1" },
			}),
			event({ id: "plain", metadata: { invoice: "in_1" } }),
		] as never);

		const { events } = await call(creditsRouter.history, {}, { context });

		const label = {
			category: "goodwill",
			customerNote: "Sorry for the outage",
		};
		expect(events[0]).toMatchObject({ manualGrant: label });
		expect(events[1]).toMatchObject({ manualGrant: label });
		expect(events[2]).toMatchObject({ manualGrant: null });
		// Event metadata (admin ids, invoices) is never returned.
		for (const e of events) expect(e).not.toHaveProperty("metadata");
		expect(db.getCreditPackageLabels).toHaveBeenCalledWith(["pkg-1", "pkg-1"]);
	});
});

// QA B08: usage showed as "+2921 · Monthly" like a grant — every stored
// amount is positive and the consume source (`recurring`) read as a label.
describe("credits.history — usage vs. grants", () => {
	it("usage is negative and of kind usage; grants stay positive with their kind", async () => {
		vi.mocked(db.getCreditEventsForUser).mockResolvedValue([
			event({
				id: "chat",
				amount: 2921,
				source: "recurring",
				reason: "chat.messages.send",
			}),
			event({
				id: "seeded",
				amount: 1200,
				source: "recurring",
				reason: "ai_chat_message",
			}),
			event({
				id: "allowance",
				amount: 10000,
				source: "plan_grant",
				reason: "plan_grant",
			}),
			event({
				id: "topup",
				amount: 5000,
				packageId: "pkg-9",
				reason: "topup_purchase",
			}),
			event({ id: "support", packageId: "pkg-1", reason: "manual_grant" }),
			event({
				id: "expired",
				amount: 300,
				source: "reset",
				reason: "expired",
			}),
		] as never);

		const { events } = await call(creditsRouter.history, {}, { context });

		expect(events.map((e) => [e.id, e.kind, e.signedAmount])).toEqual([
			["chat", "usage", -2921],
			["seeded", "usage", -1200],
			["allowance", "allowance", 10000],
			["topup", "topup", 5000],
			["support", "support", 100],
			["expired", "removal", -300],
		]);
	});
});
