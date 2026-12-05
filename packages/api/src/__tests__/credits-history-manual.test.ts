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
