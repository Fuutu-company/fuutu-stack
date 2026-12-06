import { afterEach, describe, expect, it, vi } from "vitest";

import {
	consoleAuditSink,
	getAuditSink,
	getAuditSinks,
	resetAuditSinks,
	setAuditSink,
	setAuditSinks,
} from "../audit";
import {
	createAuditLogger,
	flushAuditLogs,
	resetAuditWriterForTesting,
} from "../audit-writer";
import type { AuditEvent, AuditSink } from "../types";

const ORIGINAL_SINK_ENV = process.env.LOG_AUDIT_SINK;

// Back to the unregistered default after every test — tests that swap the
// sinks must not leak into each other.
afterEach(() => {
	resetAuditSinks();
	resetAuditWriterForTesting();
	if (ORIGINAL_SINK_ENV === undefined) delete process.env.LOG_AUDIT_SINK;
	else process.env.LOG_AUDIT_SINK = ORIGINAL_SINK_ENV;
	vi.restoreAllMocks();
});

const okSink = (): AuditSink => ({
	record: vi.fn().mockResolvedValue(undefined),
});
const failingSink = (message = "DB down"): AuditSink => ({
	record: vi.fn().mockRejectedValue(new Error(message)),
});

describe("consoleAuditSink", () => {
	it("records an event via console.info", async () => {
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
		const event: AuditEvent = {
			action: "auth.sign_in",
			userId: "u1",
			ip: "127.0.0.1",
		};
		await consoleAuditSink.record(event);
		expect(infoSpy).toHaveBeenCalledWith(
			"[audit] auth.sign_in",
			expect.objectContaining({ userId: "u1", ip: "127.0.0.1" }),
		);
	});

	it("handles null userId and missing metadata", async () => {
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
		await consoleAuditSink.record({ action: "anon.ping" });
		expect(infoSpy).toHaveBeenCalledWith(
			"[audit] anon.ping",
			expect.objectContaining({ userId: null, ip: null }),
		);
	});

	it("lets canonical fields win over colliding metadata keys", async () => {
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
		await consoleAuditSink.record({
			action: "auth.sign_in",
			userId: "u123",
			metadata: { userId: "spoofed", ip: "9.9.9.9" },
		});
		expect(infoSpy).toHaveBeenCalledWith(
			"[audit] auth.sign_in",
			expect.objectContaining({ userId: "u123", ip: null }),
		);
	});

	it("drops api-key/session/cookie/private/secret metadata keys", async () => {
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
		await consoleAuditSink.record({
			action: "auth.sign_in",
			metadata: {
				method: "oauth",
				api_key: "k1",
				apiKey: "k2",
				credential: "c",
				sessionToken: "s",
				cookie: "c=1",
				privateKey: "p",
				resetToken: "t",
				password: "pw",
			},
		});
		const line = infoSpy.mock.calls[0]?.[1] as Record<string, unknown>;
		expect(line.method).toBe("oauth");
		for (const key of [
			"api_key",
			"apiKey",
			"credential",
			"sessionToken",
			"cookie",
			"privateKey",
			"resetToken",
			"password",
		]) {
			expect(line).not.toHaveProperty(key);
		}
	});
});

describe("audit sinks", () => {
	it("defaults to the console sink while no sink is registered", () => {
		delete process.env.LOG_AUDIT_SINK;
		expect(getAuditSinks()).toEqual([consoleAuditSink]);
	});

	it("has no default sink when LOG_AUDIT_SINK has no console entry", () => {
		process.env.LOG_AUDIT_SINK = "db";
		expect(getAuditSinks()).toEqual([]);
		process.env.LOG_AUDIT_SINK = "none";
		expect(getAuditSinks()).toEqual([]);
	});

	it("warns once when db is configured but never registered (outside tests)", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		vi.stubEnv("NODE_ENV", "production");
		delete process.env.LOG_AUDIT_SINK;
		getAuditSinks();
		getAuditSinks();
		vi.unstubAllEnvs();
		expect(warn).toHaveBeenCalledTimes(1);
		expect(String(warn.mock.calls[0]?.[0])).toContain("registerAuditSinks");
	});

	it("keeps registered sinks on globalThis — shared across module instances", async () => {
		const sink = okSink();
		setAuditSinks([sink]);
		vi.resetModules();
		const fresh = await import("../audit");
		expect(fresh.getAuditSinks()).toEqual([sink]);
	});

	it("setAuditSink replaces every sink with one", () => {
		setAuditSinks([okSink(), okSink()]);
		const custom = okSink();
		setAuditSink(custom);
		expect(getAuditSinks()).toEqual([custom]);
		expect(getAuditSink()).toBe(custom);
	});

	it("getAuditSink fans out to several sinks and rejects on a failure", async () => {
		const a = okSink();
		const b = failingSink();
		setAuditSinks([a, b]);
		await expect(getAuditSink().record({ action: "x.y" })).rejects.toThrow(
			"DB down",
		);
		expect(a.record).toHaveBeenCalled();
	});
});

describe("createAuditLogger", () => {
	it("returns an AuditLogger with a record method", () => {
		const audit = createAuditLogger({ scope: "auth" });
		expect(typeof audit.record).toBe("function");
	});

	it("writes the full event to every active sink", async () => {
		const a = okSink();
		const b = okSink();
		setAuditSinks([a, b]);
		const event = {
			action: "auth.sign_in",
			userId: "u123",
			ip: "1.2.3.4",
			metadata: { method: "password", resetToken: "secret-value" },
		};
		await createAuditLogger({ scope: "auth" }).record(event);
		await flushAuditLogs();
		// Unknown legacy ids land in the `custom` category; metadata is
		// redacted before any sink sees it (the reset token never arrives).
		const stored = expect.objectContaining({
			action: "auth.sign_in",
			eventId: "auth.sign_in",
			category: "custom",
			userId: "u123",
			ip: "1.2.3.4",
			metadata: { method: "password" },
		});
		expect(a.record).toHaveBeenCalledWith(stored);
		expect(b.record).toHaveBeenCalledWith(stored);
	});

	it("prints nothing when the console sink is not active", async () => {
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
		setAuditSinks([okSink()]);
		await createAuditLogger({ scope: "auth" }).record({ action: "a.b" });
		await flushAuditLogs();
		expect(infoSpy).not.toHaveBeenCalled();
	});

	it("writes nothing with LOG_AUDIT_SINK=none", async () => {
		const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
		process.env.LOG_AUDIT_SINK = "none";
		await createAuditLogger().record({ action: "a.b" });
		await flushAuditLogs();
		expect(infoSpy).not.toHaveBeenCalled();
	});

	it("keeps writing to the other sinks when one fails", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		const ok = okSink();
		setAuditSinks([failingSink(), ok]);
		await createAuditLogger({ scope: "auth" }).record({ action: "a.b" });
		await flushAuditLogs();
		expect(ok.record).toHaveBeenCalled();
	});

	it("surfaces sink failures as error logs (never throws)", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		setAuditSink(failingSink());

		const audit = createAuditLogger({ scope: "auth" });
		await expect(
			audit.record({ action: "test.action", userId: "u1" }),
		).resolves.toBeUndefined();
		await flushAuditLogs();

		// Batched writes report under the writer's tag.
		expect(errorSpy).toHaveBeenCalledWith(
			"[audit] audit sink failure",
			expect.objectContaining({ action: "test.action", error: "DB down" }),
		);
	});

	it("still resolves when both the sink and the evlog reporting throw", async () => {
		const { log: evlogLog } = await import("evlog");
		vi.spyOn(console, "error").mockImplementation(() => {});
		vi.spyOn(evlogLog, "error").mockImplementation(() => {
			throw new Error("evlog broken");
		});
		setAuditSink(failingSink());
		await expect(
			createAuditLogger({ scope: "auth" }).record({ action: "test.action" }),
		).resolves.toBeUndefined();
		await expect(flushAuditLogs()).resolves.toBeUndefined();
	});

	it("still resolves when console.error also throws", async () => {
		const { log: evlogLog } = await import("evlog");
		vi.spyOn(evlogLog, "error").mockImplementation(() => {
			throw new Error("evlog broken");
		});
		vi.spyOn(console, "error").mockImplementation(() => {
			throw new Error("console broken");
		});
		setAuditSink(failingSink());
		await expect(
			createAuditLogger({ scope: "auth" }).record({ action: "test.action" }),
		).resolves.toBeUndefined();
		await expect(flushAuditLogs()).resolves.toBeUndefined();
	});

	it("also reports sink failures through evlog so drains see them", async () => {
		const { log: evlogLog } = await import("evlog");
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const evlogSpy = vi.spyOn(evlogLog, "error").mockImplementation(() => {});
		setAuditSink(failingSink());

		await createAuditLogger({ scope: "auth" }).record({
			action: "test.action",
			userId: "u1",
		});
		await flushAuditLogs();

		expect(evlogSpy).toHaveBeenCalledWith(
			expect.objectContaining({
				tag: "audit",
				action: "test.action",
				error: "DB down",
			}),
		);
		expect(errorSpy).toHaveBeenCalled();
	});
});

/**
 * Impersonation starts and irreversible support actions must not happen
 * without a persisted row — `recordStrict` rejects when a sink fails.
 */
describe("createAuditLogger().recordStrict", () => {
	it("persists via every active sink", async () => {
		const sink = okSink();
		setAuditSink(sink);
		await createAuditLogger({ scope: "admin" }).recordStrict({
			action: "admin.user.impersonate_start",
			userId: "admin-1",
		});
		expect(sink.record).toHaveBeenCalledWith(
			expect.objectContaining({
				action: "admin.user.impersonate_start",
				category: "impersonation",
				scope: "system",
				userId: "admin-1",
			}),
		);
	});

	it("rejects when any sink fails", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		setAuditSinks([okSink(), failingSink()]);
		await expect(
			createAuditLogger({ scope: "admin" }).recordStrict({
				action: "admin.user.delete",
				userId: "admin-1",
			}),
		).rejects.toThrow("DB down");
	});

	it("succeeds with the default console sink", async () => {
		vi.spyOn(console, "info").mockImplementation(() => {});
		await expect(
			createAuditLogger({ scope: "admin" }).recordStrict({
				action: "admin.user.ban",
			}),
		).resolves.toBeUndefined();
	});
});
