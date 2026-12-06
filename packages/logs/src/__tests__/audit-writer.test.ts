import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAuditSinks, setAuditSinks } from "../audit";
import { type AuditConfig, auditConfig } from "../audit-config";
import {
	audit,
	flushAuditLogs,
	getAuditStats,
	resetAuditWriterForTesting,
	setAuditConfigForTesting,
	setAuditContextProvider,
} from "../audit-writer";
import type { AuditEvent, AuditSink } from "../types";

let written: AuditEvent[];
let sink: AuditSink;

const configWith = (patch: Partial<AuditConfig>): AuditConfig => ({
	...auditConfig,
	...patch,
});

beforeEach(() => {
	written = [];
	sink = {
		record: vi.fn(async (event: AuditEvent) => {
			written.push(event);
		}),
		recordMany: vi.fn(async (events: readonly AuditEvent[]) => {
			written.push(...events);
		}),
	};
	setAuditSinks([sink]);
});

afterEach(() => {
	resetAuditWriterForTesting();
	resetAuditSinks();
	setAuditConfigForTesting(null);
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe("audit.record (batched)", () => {
	it("returns before anything is written and writes in one bulk call", async () => {
		await audit.record("org.created", { userId: "u1", organizationId: "o1" });
		await audit.record("org.updated", { userId: "u1", organizationId: "o1" });
		expect(written).toHaveLength(0);
		await flushAuditLogs();
		expect(sink.recordMany).toHaveBeenCalledTimes(1);
		expect(written.map((e) => e.eventId)).toEqual([
			"org.created",
			"org.updated",
		]);
	});

	it("flushes by itself after flushMs", async () => {
		vi.useFakeTimers();
		await audit.record("org.created", { organizationId: "o1" });
		await vi.advanceTimersByTimeAsync(auditConfig.write.flushMs + 10);
		expect(written).toHaveLength(1);
	});

	it("fills in catalog fields, scope and target type", async () => {
		await audit.record("org.member.removed", {
			userId: "u1",
			organizationId: "o1",
			targetId: "u2",
			metadata: { role: "member", email: "x@y.z" },
		});
		await flushAuditLogs();
		expect(written[0]).toMatchObject({
			action: "org.member.removed",
			category: "members",
			severity: "warning",
			scope: "org",
			outcome: "success",
			actorType: "user",
			actorId: "u1",
			targetType: "user",
			targetId: "u2",
			metadata: { role: "member" },
		});
		expect(written[0]?.createdAt).toBeInstanceOf(Date);
	});

	it("stores target label, typed details and changes in metadata", async () => {
		await audit.record("api_key.created", {
			userId: "u1",
			targetId: "k1",
			targetLabel: "CI deploy",
			details: {
				name: "CI deploy",
				prefix: "futu_sk_ab...",
				key: "futu_sk_secret",
				scopes: ["read"],
			},
		});
		await audit.record("org.member.role_changed", {
			userId: "u1",
			organizationId: "o1",
			targetId: "u2",
			targetLabel: "bob@example.com",
			changes: { role: { from: "member", to: "admin" } },
		});
		await flushAuditLogs();
		const key = written.find((e) => e.eventId === "api_key.created");
		expect(key).toMatchObject({
			targetType: "api_key",
			targetId: "k1",
			metadata: {
				targetLabel: "CI deploy",
				name: "CI deploy",
				prefix: "futu_sk_ab...",
				scopes: ["read"],
			},
		});
		expect(JSON.stringify(key)).not.toContain("futu_sk_secret");
		const role = written.find((e) => e.eventId === "org.member.role_changed");
		// User targets are labelled at read time — no email copied in.
		expect(role?.metadata).toEqual({
			changes: { role: { from: "member", to: "admin" } },
		});
	});

	it("removes an invitee's email under the anonymize identity mode", async () => {
		setAuditConfigForTesting(
			configWith({
				privacy: {
					...auditConfig.privacy,
					identity: { system: "keep", org: "anonymize" },
				},
			}),
		);
		await audit.record("org.invitation.created", {
			userId: "u1",
			organizationId: "o1",
			targetId: "inv1",
			targetLabel: "bob@example.com",
			details: { role: "member" },
		});
		await flushAuditLogs();
		expect(written[0]?.metadata).toEqual({ role: "member" });
		expect(JSON.stringify(written[0])).not.toContain("bob@example.com");
	});

	it("resolves scope auto from the organization", async () => {
		await audit.record("api_key.created", { userId: "u1" });
		await audit.record("api_key.created", {
			userId: "u1",
			organizationId: "o1",
		});
		await flushAuditLogs();
		expect(written.map((e) => e.scope)).toEqual(["user", "org"]);
	});

	it("writes nothing for a disabled event and counts it", async () => {
		setAuditConfigForTesting(configWith({ events: { "org.created": false } }));
		await audit.record("org.created", { organizationId: "o1" });
		await flushAuditLogs();
		expect(written).toHaveLength(0);
		expect(getAuditStats().disabled).toBe(1);
	});

	it("drops and counts events beyond maxQueue", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		setAuditConfigForTesting(
			configWith({
				write: { ...auditConfig.write, maxQueue: 2, flushMs: 60_000 },
			}),
		);
		for (let i = 0; i < 5; i++) {
			await audit.record("org.updated", { organizationId: "o1" });
		}
		// Preparation is async — let it settle without flushing.
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(getAuditStats()).toMatchObject({ queued: 2, dropped: 3 });
		await flushAuditLogs();
		expect(written).toHaveLength(2);
	});

	it("never throws when a sink fails and counts the failure", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		setAuditSinks([
			{ record: vi.fn().mockRejectedValue(new Error("DB down")) },
		]);
		await expect(
			audit.record("org.created", { organizationId: "o1" }),
		).resolves.toBeUndefined();
		await flushAuditLogs();
		expect(getAuditStats().failed).toBe(1);
	});

	it("takes actor, ip and user agent from the request context; input wins", async () => {
		setAuditContextProvider(() => ({
			userId: "ctx-user",
			ip: "198.51.100.1",
			userAgent: "ctx-agent",
			requestId: "req-1",
		}));
		await audit.record("org.created", { organizationId: "o1" });
		await audit.record("org.created", { organizationId: "o1", userId: "u9" });
		await flushAuditLogs();
		expect(written[0]).toMatchObject({
			userId: "ctx-user",
			ip: "198.51.100.1",
			userAgent: "ctx-agent",
			requestId: "req-1",
		});
		expect(written[1]?.userId).toBe("u9");
	});

	it("applies the identity mode per scope", async () => {
		setAuditConfigForTesting(
			configWith({
				privacy: {
					...auditConfig.privacy,
					identity: { system: "keep", org: "pseudonymize" },
				},
			}),
		);
		await audit.record("org.created", {
			organizationId: "o1",
			userId: "u1",
			ip: "203.0.113.9",
			userAgent: "ua",
		});
		await audit.record("auth.sign_up", {
			userId: "u1",
			ip: "203.0.113.9",
			userAgent: "ua",
		});
		await flushAuditLogs();
		// Hashing is async — rows keep their createdAt, not queue order.
		const org = written.find((e) => e.eventId === "org.created");
		const user = written.find((e) => e.eventId === "auth.sign_up");
		expect(org?.userId).toBeNull();
		expect(org?.actorId).toMatch(/^anon_/);
		expect(org?.ip).toMatch(/^anon_/);
		expect(user).toMatchObject({
			userId: "u1",
			ip: "203.0.113.9",
			userAgent: "ua",
		});
	});

	/**
	 * Regression: a flood (denied requests, a busy tenant) filled the queue
	 * and the next impersonation start or support action was dropped.
	 */
	it("never drops critical or required events when the queue is full", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		setAuditConfigForTesting(
			configWith({
				write: { ...auditConfig.write, maxQueue: 1, flushMs: 60_000 },
			}),
		);
		await audit.record("org.updated", { organizationId: "o1" });
		await audit.record("org.updated", { organizationId: "o1" });
		await audit.record("admin.user.impersonate_start", { userId: "admin" });
		await audit.record("admin.user.ban", { userId: "admin" });
		await audit.record("org.deleted", { organizationId: "o1" });
		await new Promise((resolve) => setTimeout(resolve, 0));
		// Written straight through the sinks, not queued and not dropped.
		expect(written.map((e) => e.eventId).sort()).toEqual([
			"admin.user.ban",
			"admin.user.impersonate_start",
			"org.deleted",
		]);
		expect(getAuditStats()).toMatchObject({ queued: 1, dropped: 1 });
	});

	it("caps user agent, ids and other strings at maxStringLength", async () => {
		setAuditConfigForTesting(
			configWith({
				limits: { ...auditConfig.limits, maxStringLength: 20 },
			}),
		);
		await audit.record("org.created", {
			organizationId: "o1",
			userId: "u1",
			userAgent: "U".repeat(5000),
			ip: "1".repeat(100),
			targetId: "t".repeat(100),
			requestId: "r".repeat(100),
		});
		await flushAuditLogs();
		const [event] = written;
		expect(event?.userAgent?.length).toBeLessThanOrEqual(21);
		expect(event?.ip?.length).toBeLessThanOrEqual(21);
		expect(event?.targetId?.length).toBeLessThanOrEqual(21);
		expect(event?.requestId?.length).toBeLessThanOrEqual(21);
	});
});

describe("audit.record (sync mode)", () => {
	it("writes before it resolves", async () => {
		setAuditConfigForTesting(
			configWith({ write: { ...auditConfig.write, mode: "sync" } }),
		);
		await audit.record("org.created", { organizationId: "o1" });
		expect(written).toHaveLength(1);
	});
});

describe("audit.recordStrict", () => {
	it("writes before it resolves, bypassing the queue", async () => {
		await audit.recordStrict("admin.user.delete", { userId: "admin" });
		expect(written).toHaveLength(1);
		expect(written[0]?.category).toBe("admin");
	});

	it("rejects when a sink fails", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		setAuditSinks([{ record: vi.fn().mockRejectedValue(new Error("down")) }]);
		await expect(
			audit.recordStrict("admin.user.delete", { userId: "admin" }),
		).rejects.toThrow("down");
	});

	it("resolves without a row when the event is disabled", async () => {
		setAuditConfigForTesting(configWith({ enabled: false }));
		await expect(
			audit.recordStrict("admin.user.delete", { userId: "admin" }),
		).resolves.toBeUndefined();
		expect(written).toHaveLength(0);
	});
});

describe("performance", () => {
	it("keeps record() cheap: 10k calls enqueue in well under a second", async () => {
		setAuditConfigForTesting(
			configWith({
				write: {
					...auditConfig.write,
					maxQueue: 20_000,
					flushMs: 60_000,
					batchSize: 50_000,
				},
			}),
		);
		// CPU time (user + system), not wall-clock: what record() itself costs,
		// independent of a loaded CI runner (pnpm test runs every package in
		// parallel; wall-clock took 1.3–2 s there against ~28 ms locally).
		const started = process.cpuUsage();
		for (let i = 0; i < 10_000; i++) {
			void audit.record("org.updated", {
				organizationId: "o1",
				metadata: { changedFields: ["name"] },
			});
		}
		const used = process.cpuUsage(started);
		const elapsed = (used.user + used.system) / 1000;
		await flushAuditLogs();
		expect(written).toHaveLength(10_000);
		expect(elapsed).toBeLessThan(1000);
	});
});
