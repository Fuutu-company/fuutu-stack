import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../prisma/client", () => ({
	db: {
		auditLog: { findMany: vi.fn() },
		invoice: { findMany: vi.fn() },
		apiKey: { findMany: vi.fn(), count: vi.fn() },
	},
}));

import { db } from "../../prisma/client";
import {
	countApiKeys,
	countOrgApiKeys,
	listApiKeys,
	listOrgApiKeys,
} from "../../prisma/queries/api-key";
import {
	listAuditLogDates,
	listAuditLogs,
} from "../../prisma/queries/audit-log";
import { listInvoicesByUser } from "../../prisma/queries/invoice";

// Owner-scope options used by the dashboard: an org member's own rows in
// one org (org + user), and personal-only rows (organizationId = null).
// The defaults stay unchanged for the existing endpoints.

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(db.auditLog.findMany).mockResolvedValue([] as never);
	vi.mocked(db.invoice.findMany).mockResolvedValue([] as never);
	vi.mocked(db.apiKey.findMany).mockResolvedValue([] as never);
	vi.mocked(db.apiKey.count).mockResolvedValue(0 as never);
});

const since = new Date("2026-10-15T00:00:00Z");

describe("listAuditLogs", () => {
	it("filters by organizationId and userId together", async () => {
		await listAuditLogs({ userId: "u1", organizationId: "org1", take: 8 });

		expect(db.auditLog.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: { userId: "u1", organizationId: "org1" },
				take: 8,
			}),
		);
	});

	it("keeps the user-only filter by default", async () => {
		await listAuditLogs({ userId: "u1" });

		expect(db.auditLog.findMany).toHaveBeenCalledWith(
			expect.objectContaining({ where: { userId: "u1" } }),
		);
	});

	// Regression (QA B11): the dashboard feed showed `api.<procedure>` rows.
	it("leaves out the api.* safety-net rows with withoutApiNet", async () => {
		await listAuditLogs({ userId: "u1", withoutApiNet: true });

		expect(db.auditLog.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: { userId: "u1", NOT: { eventId: { startsWith: "api." } } },
			}),
		);
	});
});

describe("listAuditLogDates", () => {
	it("filters by organizationId and userId together", async () => {
		await listAuditLogDates({ organizationId: "org1", userId: "u1", since });

		expect(db.auditLog.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: {
					organizationId: "org1",
					userId: "u1",
					createdAt: { gte: since },
				},
			}),
		);
	});
});

describe("personal-only owner filters", () => {
	it("listInvoicesByUser excludes org invoices with personalOnly", async () => {
		await listInvoicesByUser("u1", { take: 5, personalOnly: true });

		expect(db.invoice.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: { userId: "u1", organizationId: null },
				take: 5,
			}),
		);
	});

	it("listInvoicesByUser keeps org invoices by default", async () => {
		await listInvoicesByUser("u1");

		expect(db.invoice.findMany).toHaveBeenCalledWith(
			expect.objectContaining({ where: { userId: "u1" } }),
		);
	});

	it("listApiKeys excludes org keys with personalOnly", async () => {
		await listApiKeys("u1", { take: 5, personalOnly: true });

		expect(db.apiKey.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: { userId: "u1", revokedAt: null, organizationId: null },
			}),
		);
	});

	it("listApiKeys keeps org keys by default", async () => {
		await listApiKeys("u1");

		expect(db.apiKey.findMany).toHaveBeenCalledWith(
			expect.objectContaining({ where: { userId: "u1", revokedAt: null } }),
		);
	});

	it("countApiKeys excludes org keys with personalOnly", async () => {
		await countApiKeys("u1", { personalOnly: true });

		expect(db.apiKey.count).toHaveBeenCalledWith({
			where: { userId: "u1", revokedAt: null, organizationId: null },
		});
	});

	it("countApiKeys keeps org keys by default", async () => {
		await countApiKeys("u1");

		expect(db.apiKey.count).toHaveBeenCalledWith({
			where: { userId: "u1", revokedAt: null },
		});
	});

	// Regression (QA B10): plan limits counted expired keys.
	it("countApiKeys and countOrgApiKeys with live leave out expired keys", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		const now = new Date("2026-12-05T12:00:00Z");
		vi.setSystemTime(now);
		try {
			await countApiKeys("u1", { personalOnly: true, live: true });
			await countOrgApiKeys("org-1", { live: true });
		} finally {
			vi.useRealTimers();
		}
		const unexpired = [{ expiresAt: null }, { expiresAt: { gt: now } }];
		expect(db.apiKey.count).toHaveBeenNthCalledWith(1, {
			where: {
				userId: "u1",
				revokedAt: null,
				organizationId: null,
				OR: unexpired,
			},
		});
		expect(db.apiKey.count).toHaveBeenNthCalledWith(2, {
			where: { organizationId: "org-1", revokedAt: null, OR: unexpired },
		});
	});
});

// Scope filter for the contextual key lists (e.g. only `mcp` keys).
describe("API key scope filter", () => {
	beforeEach(() => vi.clearAllMocks());

	it("listOrgApiKeys keeps only keys listing the scope", async () => {
		await listOrgApiKeys("org-1", { take: 100, scope: "mcp" });

		expect(db.apiKey.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: {
					organizationId: "org-1",
					revokedAt: null,
					scopes: { has: "mcp" },
				},
				take: 100,
			}),
		);
	});

	it("countOrgApiKeys counts only keys listing the scope", async () => {
		await countOrgApiKeys("org-1", { scope: "mcp" });

		expect(db.apiKey.count).toHaveBeenCalledWith({
			where: {
				organizationId: "org-1",
				revokedAt: null,
				scopes: { has: "mcp" },
			},
		});
	});

	it("listApiKeys and countApiKeys filter the user's keys by scope", async () => {
		await listApiKeys("u1", { scope: "api" });
		await countApiKeys("u1", { scope: "api" });

		expect(db.apiKey.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: { userId: "u1", revokedAt: null, scopes: { has: "api" } },
			}),
		);
		expect(db.apiKey.count).toHaveBeenCalledWith({
			where: { userId: "u1", revokedAt: null, scopes: { has: "api" } },
		});
	});

	it("without a scope the org filter is unchanged", async () => {
		await countOrgApiKeys("org-1");

		expect(db.apiKey.count).toHaveBeenCalledWith({
			where: { organizationId: "org-1", revokedAt: null },
		});
	});
});
