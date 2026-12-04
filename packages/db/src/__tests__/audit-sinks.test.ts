import { consoleAuditSink, getAuditSinks, resetAuditSinks } from "@fuutu/logs";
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

/**
 * Regression: the db sink used to be registered as an import side-effect
 * of @fuutu/auth — processes that never imported it silently lost the
 * trail. Registration is now one explicit boot call.
 */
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
});
