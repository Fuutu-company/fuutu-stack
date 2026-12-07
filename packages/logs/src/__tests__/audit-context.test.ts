import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAuditSinks, setAuditSinks } from "../audit";
import {
	getAuditContext,
	runWithAuditContext,
	setAuditContext,
} from "../audit-context";
import {
	audit,
	flushAuditLogs,
	resetAuditWriterForTesting,
} from "../audit-writer";
import type { AuditEvent } from "../types";

let written: AuditEvent[];

beforeEach(() => {
	written = [];
	setAuditSinks([
		{
			record: vi.fn(async (event: AuditEvent) => {
				written.push(event);
			}),
		},
	]);
});

afterEach(() => {
	resetAuditWriterForTesting();
	resetAuditSinks();
});

describe("audit request context", () => {
	it("adds the request's details and actor to every event inside it", async () => {
		await runWithAuditContext(
			{ ip: "203.0.113.9", userAgent: "UA", source: "api", requestId: "r1" },
			async () => {
				setAuditContext({ userId: "u1", actorType: "user", actorId: "u1" });
				await Promise.resolve();
				await audit.record("org.updated", { organizationId: "o1" });
			},
		);
		await flushAuditLogs();
		expect(written[0]).toMatchObject({
			eventId: "org.updated",
			userId: "u1",
			actorType: "user",
			ip: "203.0.113.9",
			userAgent: "UA",
			source: "api",
			requestId: "r1",
			organizationId: "o1",
		});
	});

	it("lets explicit fields win, null included", async () => {
		await runWithAuditContext({ ip: "203.0.113.9", userId: "u1" }, () =>
			audit.record("auth.session.created", { userId: "u2", ip: null }),
		);
		await flushAuditLogs();
		expect(written[0]).toMatchObject({ userId: "u2", ip: null });
	});

	it("keeps concurrent requests apart", async () => {
		await Promise.all(
			["a", "b"].map((id) =>
				runWithAuditContext({ requestId: id }, async () => {
					await new Promise((resolve) => setTimeout(resolve, 5));
					setAuditContext({ userId: `user-${id}` });
					await audit.record("org.updated", {});
				}),
			),
		);
		await flushAuditLogs();
		const byRequest = Object.fromEntries(
			written.map((e) => [e.requestId, e.userId]),
		);
		expect(byRequest).toEqual({ a: "user-a", b: "user-b" });
	});

	it("does nothing outside a request", async () => {
		setAuditContext({ userId: "u1" });
		expect(getAuditContext()).toBeUndefined();
		await audit.record("system.job.failed", {});
		await flushAuditLogs();
		expect(written[0]?.userId ?? null).toBeNull();
	});
});
