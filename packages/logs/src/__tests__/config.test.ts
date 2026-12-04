import { afterEach, describe, expect, it, vi } from "vitest";
import { logsConfig } from "../config";

const ORIGINAL = {
	LOG_DRAIN: process.env.LOG_DRAIN,
	LOG_AUDIT_SINK: process.env.LOG_AUDIT_SINK,
	LOG_LEVEL: process.env.LOG_LEVEL,
};

afterEach(() => {
	for (const [k, v] of Object.entries(ORIGINAL)) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
});

describe("logsConfig", () => {
	it("defaults to no extra drains, db + console audit sinks, info level", () => {
		delete process.env.LOG_DRAIN;
		delete process.env.LOG_AUDIT_SINK;
		delete process.env.LOG_LEVEL;
		expect(logsConfig.drains).toEqual([]);
		expect(logsConfig.auditSinks).toEqual(["db", "console"]);
		expect(logsConfig.auditSink).toBe("db");
		expect(logsConfig.level).toBe("info");
	});

	it("treats empty LOG_LEVEL and LOG_AUDIT_SINK as unset without warning", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		process.env.LOG_LEVEL = "";
		process.env.LOG_AUDIT_SINK = "";
		expect(logsConfig.level).toBe("info");
		expect(logsConfig.auditSinks).toEqual(["db", "console"]);
		expect(warn).not.toHaveBeenCalled();
		warn.mockRestore();
	});

	it("parses single drain from LOG_DRAIN", () => {
		process.env.LOG_DRAIN = "sentry";
		expect(logsConfig.drains).toEqual(["sentry"]);
	});

	it("parses multiple comma-separated drains", () => {
		process.env.LOG_DRAIN = "sentry,fs";
		expect(logsConfig.drains).toEqual(["sentry", "fs"]);
	});

	it("filters out 'console' from drains (always on by default)", () => {
		process.env.LOG_DRAIN = "console,sentry";
		expect(logsConfig.drains).toEqual(["sentry"]);
	});

	it("ignores invalid drain names", () => {
		process.env.LOG_DRAIN = "bogus,sentry";
		expect(logsConfig.drains).toEqual(["sentry"]);
	});

	it("handles empty LOG_DRAIN", () => {
		process.env.LOG_DRAIN = "";
		expect(logsConfig.drains).toEqual([]);
	});

	it("reads a single audit sink from env", () => {
		process.env.LOG_AUDIT_SINK = "db";
		expect(logsConfig.auditSinks).toEqual(["db"]);
		expect(logsConfig.auditSink).toBe("db");
		process.env.LOG_AUDIT_SINK = "console";
		expect(logsConfig.auditSinks).toEqual(["console"]);
		expect(logsConfig.auditSink).toBe("console");
	});

	it("reads several comma-separated audit sinks, deduplicated", () => {
		process.env.LOG_AUDIT_SINK = " DB , console,db ";
		expect(logsConfig.auditSinks).toEqual(["db", "console"]);
	});

	it('turns every audit sink off with "none"', () => {
		process.env.LOG_AUDIT_SINK = "none";
		expect(logsConfig.auditSinks).toEqual([]);
	});

	it("reads level from env", () => {
		process.env.LOG_LEVEL = "debug";
		expect(logsConfig.level).toBe("debug");
	});

	it("ignores audit sink names with no implementation", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		process.env.LOG_AUDIT_SINK = "axiom,db";
		expect(logsConfig.auditSinks).toEqual(["db"]);
		warn.mockRestore();
	});

	it("falls back to the default when no audit sink name is valid", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		process.env.LOG_AUDIT_SINK = "bogus";
		expect(logsConfig.auditSinks).toEqual(["db", "console"]);
		expect(warn).toHaveBeenCalledWith(
			expect.stringContaining("LOG_AUDIT_SINK"),
		);
		warn.mockRestore();
	});

	it("strips line breaks from untrusted values in warnings", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		process.env.LOG_DRAIN = "bogus\ninjected";
		expect(logsConfig.drains).toEqual([]);
		expect(String(warn.mock.calls[0]?.[0])).not.toMatch(/[\r\n]/);

		process.env.LOG_LEVEL = "bogus\r\ninjected";
		expect(logsConfig.level).toBe("info");
		expect(String(warn.mock.calls[1]?.[0])).not.toMatch(/[\r\n]/);
		warn.mockRestore();
	});

	it("warns on invalid LOG_LEVEL", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		process.env.LOG_LEVEL = "bogus";
		expect(logsConfig.level).toBe("info");
		expect(warn).toHaveBeenCalledWith(expect.stringContaining("LOG_LEVEL"));
		warn.mockRestore();
	});
});
