import {
	auditConfig,
	consoleAuditSink,
	getAuditSinks,
	resetAuditSinks,
	setAuditConfigForTesting,
} from "@fuutu/logs";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../prisma/client", () => ({
	db: { auditLog: { create: vi.fn() } },
}));

import { prismaAuditSink, registerAuditSinks } from "../../prisma/sinks/audit";

const ORIGINAL = process.env.LOG_AUDIT_SINK;

afterEach(() => {
	resetAuditSinks();
	if (ORIGINAL === undefined) delete process.env.LOG_AUDIT_SINK;
	else process.env.LOG_AUDIT_SINK = ORIGINAL;
});

// Registration is an explicit boot call; an import side effect silently lost the trail in some processes.
describe("registerAuditSinks", () => {
	it("registers db and console by default", () => {
		delete process.env.LOG_AUDIT_SINK;
		expect(registerAuditSinks()).toEqual(["db", "console"]);
		expect(getAuditSinks()).toEqual([prismaAuditSink, consoleAuditSink]);
	});

	it("follows LOG_AUDIT_SINK", () => {
		process.env.LOG_AUDIT_SINK = "db";
		registerAuditSinks();
		expect(getAuditSinks()).toEqual([prismaAuditSink]);
		process.env.LOG_AUDIT_SINK = "none";
		registerAuditSinks();
		expect(getAuditSinks()).toEqual([]);
	});

	it("takes an explicit list", () => {
		registerAuditSinks(["console"]);
		expect(getAuditSinks()).toEqual([consoleAuditSink]);
	});

	// No hard-coded fallback secret in production: without AUDIT_HASH_SECRET failed sign-ins keep no
	// identifier, and a `pseudonymize` mode still requires the secret.
	it("boots in production without AUDIT_HASH_SECRET, warning once", () => {
		vi.stubEnv("NODE_ENV", "production");
		vi.stubEnv("AUDIT_HASH_SECRET", "");
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		try {
			expect(() => registerAuditSinks(["console"])).not.toThrow();
			const said = [...warn.mock.calls, ...log.mock.calls].flat().join(" ");
			expect(said).toMatch(/AUDIT_HASH_SECRET/);
		} finally {
			warn.mockRestore();
			log.mockRestore();
			vi.unstubAllEnvs();
		}
	});

	it("still fails fast when pseudonymize is configured without the secret", () => {
		vi.stubEnv("NODE_ENV", "production");
		vi.stubEnv("AUDIT_HASH_SECRET", "");
		setAuditConfigForTesting({
			...auditConfig,
			privacy: {
				...auditConfig.privacy,
				identity: { system: "keep", org: "pseudonymize" },
			},
		});
		try {
			expect(() => registerAuditSinks(["console"])).toThrow(
				/AUDIT_HASH_SECRET/,
			);
			vi.stubEnv("AUDIT_HASH_SECRET", "s".repeat(32));
			expect(() => registerAuditSinks(["console"])).not.toThrow();
		} finally {
			setAuditConfigForTesting(null);
			vi.unstubAllEnvs();
		}
	});
});

describe("prismaAuditSink", () => {
	it("writes a batch with one createMany, keeping event time and catalog id", async () => {
		const { db } = await import("../../prisma/client");
		const createMany = vi.fn().mockResolvedValue({ count: 2 });
		(db.auditLog as unknown as { createMany: typeof createMany }).createMany =
			createMany;
		const at = new Date("2026-12-01T10:00:00Z");
		await prismaAuditSink.recordMany?.([
			{
				action: "org.created",
				eventId: "org.created",
				organizationId: "o1",
				createdAt: at,
			},
			{
				action: "org.updated",
				userId: "u1",
				metadata: { changedFields: ["name"] },
			},
		]);
		expect(createMany).toHaveBeenCalledTimes(1);
		const rows = createMany.mock.calls[0]?.[0].data;
		expect(rows).toHaveLength(2);
		expect(rows[0]).toMatchObject({
			eventId: "org.created",
			organizationId: "o1",
			createdAt: at,
		});
		expect(rows[1]).toMatchObject({ eventId: "org.updated", userId: "u1" });
	});
});

describe("prismaAuditSink expiry", () => {
	it("stores expiresAt for system, user and short rows; leaves org rows to the job", async () => {
		const { db } = await import("../../prisma/client");
		const createMany = vi.fn().mockResolvedValue({ count: 4 });
		(db.auditLog as unknown as { createMany: typeof createMany }).createMany =
			createMany;
		const at = new Date("2026-01-01T00:00:00Z");
		await prismaAuditSink.recordMany?.([
			{ action: "admin.user.ban", scope: "system", createdAt: at },
			{ action: "auth.sign_up", scope: "user", createdAt: at },
			{ action: "api.crm.create", scope: "org", createdAt: at },
			{ action: "org.created", scope: "org", createdAt: at },
		]);
		const rows = createMany.mock.calls[0]?.[0].data;
		const days = (d: Date | null) =>
			d ? Math.round((d.getTime() - at.getTime()) / 86_400_000) : null;
		expect(
			rows.map((r: { expiresAt: Date | null }) => days(r.expiresAt)),
		).toEqual([365, 365, 30, null]);
	});
});
