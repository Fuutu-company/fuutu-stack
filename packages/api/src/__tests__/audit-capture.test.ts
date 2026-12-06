import {
	type AuditEvent,
	audit,
	auditConfig,
	flushAuditLogs,
	resetAuditSinks,
	resetAuditWriterForTesting,
	setAuditConfigForTesting,
	setAuditSinks,
} from "@fuutu/logs";
import { runWithAuditContext } from "@fuutu/logs/server";
import { call, ORPCError, os } from "@orpc/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { auditCapture, audited, recordAudit } from "../orpc/middleware/audit";

type Ctx = {
	session: {
		user: { id: string };
		session?: { impersonatedBy?: string | null };
	} | null;
	apiKey: { id: string; organizationId: string | null } | null;
};

const base = os.$context<Ctx>().use(auditCapture);
const user: Ctx = { session: { user: { id: "u1" } }, apiKey: null };

let written: AuditEvent[];

beforeEach(() => {
	written = [];
	setAuditSinks([
		{
			record: async (event) => {
				written.push(event);
			},
		},
	]);
});

afterEach(() => {
	resetAuditWriterForTesting();
	resetAuditSinks();
	setAuditConfigForTesting(null);
});

const rename = base
	.route({ method: "POST" })
	.input(z.object({ organizationId: z.string(), name: z.string() }))
	.handler(() => ({ ok: true }));

describe("auditCapture (generic rows)", () => {
	it("records api.<path> for a mutation with the caller and the organization", async () => {
		await call(
			rename,
			{ organizationId: "o1", name: "Acme" },
			{ context: user, path: ["projects", "rename"] },
		);
		await flushAuditLogs();
		expect(written).toHaveLength(1);
		expect(written[0]).toMatchObject({
			eventId: "api.projects.rename",
			category: "api",
			scope: "org",
			organizationId: "o1",
			userId: "u1",
			actorType: "user",
			outcome: "success",
			metadata: { inputKeys: ["organizationId", "name"] },
		});
	});

	it("never records the input values", async () => {
		await call(
			rename,
			{ organizationId: "o1", name: "Secret name" },
			{ context: user, path: ["projects", "rename"] },
		);
		await flushAuditLogs();
		expect(JSON.stringify(written[0])).not.toContain("Secret name");
	});

	it("records nothing for reads", async () => {
		const read = base.route({ method: "GET" }).handler(() => 1);
		await call(read, undefined, { context: user, path: ["projects", "get"] });
		await flushAuditLogs();
		expect(written).toEqual([]);
	});

	it("records API-key callers as api_key actors", async () => {
		await call(
			rename,
			{ organizationId: "o1", name: "x" },
			{
				context: { ...user, apiKey: { id: "k1", organizationId: "o1" } },
				path: ["projects", "rename"],
			},
		);
		await flushAuditLogs();
		expect(written[0]).toMatchObject({
			actorType: "api_key",
			actorId: "k1",
			userId: "u1",
		});
	});

	it("keeps support staff's IP and user agent out during impersonation", async () => {
		await runWithAuditContext(
			{ ip: "198.51.100.7", userAgent: "Admin UA" },
			() =>
				call(
					rename,
					{ organizationId: "o1", name: "x" },
					{
						context: {
							session: {
								user: { id: "u1" },
								session: { impersonatedBy: "admin-1" },
							},
							apiKey: null,
						},
						path: ["projects", "rename"],
					},
				),
		);
		await flushAuditLogs();
		expect(written[0]).toMatchObject({
			userId: "u1",
			impersonatorId: "admin-1",
			ip: null,
			userAgent: null,
		});
	});

	it("records a refused mutation as denied, without the named organization", async () => {
		const forbidden = base
			.route({ method: "POST" })
			.input(z.object({ organizationId: z.string() }))
			.handler(() => {
				throw new ORPCError("FORBIDDEN");
			});
		await expect(
			call(
				forbidden,
				{ organizationId: "victim-org" },
				{ context: user, path: ["projects", "delete"] },
			),
		).rejects.toThrow();
		await flushAuditLogs();
		expect(written[0]).toMatchObject({
			eventId: "api.projects.delete",
			outcome: "denied",
			organizationId: null,
			metadata: { code: "FORBIDDEN" },
		});
	});

	it("does not record anonymous refusals or other errors", async () => {
		const failing = base.route({ method: "POST" }).handler(() => {
			throw new ORPCError("UNAUTHORIZED");
		});
		await expect(
			call(failing, undefined, {
				context: { session: null, apiKey: null },
				path: ["projects", "x"],
			}),
		).rejects.toThrow();
		const broken = base.route({ method: "POST" }).handler(() => {
			throw new ORPCError("BAD_REQUEST");
		});
		await expect(
			call(broken, undefined, { context: user, path: ["projects", "y"] }),
		).rejects.toThrow();
		await flushAuditLogs();
		expect(written).toEqual([]);
	});

	it("follows the config: generic rows off, single procedures off", async () => {
		setAuditConfigForTesting({
			...auditConfig,
			events: { ...auditConfig.events, "api.projects.rename": false },
		});
		await call(
			rename,
			{ organizationId: "o1", name: "x" },
			{ context: user, path: ["projects", "rename"] },
		);
		setAuditConfigForTesting({
			...auditConfig,
			capture: { ...auditConfig.capture, genericMutations: false },
		});
		await call(
			rename,
			{ organizationId: "o1", name: "x" },
			{ context: user, path: ["projects", "other"] },
		);
		await flushAuditLogs();
		expect(written).toEqual([]);
	});

	it("leaves chat and AI procedures out by default", async () => {
		await call(
			rename,
			{ organizationId: "o1", name: "x" },
			{ context: user, path: ["chat", "messages", "send"] },
		);
		await flushAuditLogs();
		expect(written).toEqual([]);
	});
});

describe("audited", () => {
	const createWebhook = base
		.route({ method: "POST" })
		.input(
			z.object({ organizationId: z.string(), events: z.array(z.string()) }),
		)
		.use(
			audited<{ organizationId: string; events: string[] }, { id: string }>(
				"webhook.endpoint.created",
				{
					target: ({ result }) => ({
						id: result.id,
						label: "hooks.example.com",
					}),
					details: ({ input }) => ({ events: input.events, url: "secret" }),
				},
			),
		)
		.handler(() => ({ id: "wh_1" }));

	it("records its own event instead of the generic row", async () => {
		await call(
			createWebhook,
			{ organizationId: "o1", events: ["member.added"] },
			{ context: user, path: ["webhooks", "create"] },
		);
		await flushAuditLogs();
		expect(written).toHaveLength(1);
		expect(written[0]).toMatchObject({
			eventId: "webhook.endpoint.created",
			organizationId: "o1",
			targetType: "webhook",
			targetId: "wh_1",
			userId: "u1",
			metadata: { events: ["member.added"], targetLabel: "hooks.example.com" },
		});
		// Fields outside the event's details schema are dropped.
		expect(written[0]?.metadata).not.toHaveProperty("url");
	});

	it("derives target, details and changes from input and result — no mapper, still a row", async () => {
		const rename = base
			.route({ method: "POST" })
			.input(z.object({ organizationId: z.string(), name: z.string() }))
			.use(
				audited<{ organizationId: string; name: string }, { previous: string }>(
					"org.updated",
					{
						target: ({ input }) => ({
							id: input.organizationId,
							label: input.name,
						}),
						changes: ({ input, result }) => ({
							name: { from: result.previous, to: input.name },
						}),
					},
				),
			)
			.handler(() => ({ previous: "Acme" }));
		const bare = base
			.route({ method: "POST" })
			.input(z.object({ organizationId: z.string() }))
			.use(audited("billing.portal.opened"))
			.handler(() => ({ url: "https://pay.example.com" }));
		await call(
			rename,
			{ organizationId: "o1", name: "Acme Inc" },
			{ context: user, path: ["organizations", "update"] },
		);
		await call(
			bare,
			{ organizationId: "o1" },
			{ context: user, path: ["payments", "portal"] },
		);
		await flushAuditLogs();
		expect(written[0]).toMatchObject({
			eventId: "org.updated",
			targetType: "organization",
			targetId: "o1",
			metadata: {
				targetLabel: "Acme Inc",
				changes: { name: { from: "Acme", to: "Acme Inc" } },
			},
		});
		expect(written[1]).toMatchObject({
			eventId: "billing.portal.opened",
			organizationId: "o1",
			userId: "u1",
		});
	});

	it("records nothing when the handler fails", async () => {
		const failing = base
			.route({ method: "POST" })
			.use(audited("webhook.endpoint.deleted"))
			.handler(() => {
				throw new ORPCError("NOT_FOUND");
			});
		await expect(
			call(failing, undefined, { context: user, path: ["webhooks", "delete"] }),
		).rejects.toThrow();
		await flushAuditLogs();
		expect(written).toEqual([]);
	});

	it("delegated: skips the generic row; the handler records the event", async () => {
		const revoke = base
			.route({ method: "POST" })
			.use(audited.delegated("api_key.revoked", "handler"))
			.handler(async ({ context }) => {
				await recordAudit(context, "api_key.revoked", {
					organizationId: "o1",
					targetId: "key_1",
				});
				return { success: true };
			});
		await call(revoke, undefined, {
			context: user,
			path: ["apiKeys", "revoke"],
		});
		await flushAuditLogs();
		expect(written.map((e) => e.eventId)).toEqual(["api_key.revoked"]);
		expect(written[0]).toMatchObject({ targetId: "key_1", userId: "u1" });
	});

	/**
	 * Regression (#8): a throwing target/metadata callback turned a
	 * mutation that had already succeeded into a 500.
	 */
	it("never fails a successful mutation when a callback throws", async () => {
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const create = base
			.route({ method: "POST" })
			.use(
				audited<unknown, { id: string }>("webhook.endpoint.created", {
					target: () => {
						throw new Error("boom");
					},
					details: () => {
						throw new Error("boom");
					},
				}),
			)
			.handler(() => ({ id: "wh_9" }));
		await expect(
			call(create, undefined, { context: user, path: ["webhooks", "create"] }),
		).resolves.toEqual({ id: "wh_9" });
		await flushAuditLogs();
		// The event is still written, without the fields that failed.
		expect(written.map((e) => e.eventId)).toEqual(["webhook.endpoint.created"]);
		expect(written[0]?.targetId).toBeNull();
		errorSpy.mockRestore();
	});
});

/**
 * Regression (#3): `audited.delegated` and systemAdminProcedure's blanket
 * `audit: "admin.*"` marker switched the generic net off — a procedure
 * that forgot its own event left no row at all.
 */
describe("auditCapture (net behind markers)", () => {
	it("still writes api.<path> when a delegated event was never recorded", async () => {
		const forgot = base
			.route({ method: "POST" })
			.use(audited.delegated("api_key.revoked", "handler"))
			.handler(() => ({ success: true }));
		await call(forgot, undefined, {
			context: user,
			path: ["apiKeys", "revoke"],
		});
		await flushAuditLogs();
		expect(written.map((e) => e.eventId)).toEqual(["api.apiKeys.revoke"]);
	});

	it("skips the net when the event was recorded deeper (a hook, domain code)", async () => {
		const viaHook = base
			.route({ method: "POST" })
			.use(audited.delegated("org.member.removed", "organizationHooks"))
			.handler(async () => {
				await new Promise((resolve) => setTimeout(resolve, 1));
				await audit.record("org.member.removed", { organizationId: "o1" });
				return { ok: true };
			});
		await call(viaHook, undefined, {
			context: user,
			path: ["organizations", "removeMember"],
		});
		await flushAuditLogs();
		expect(written.map((e) => e.eventId)).toEqual(["org.member.removed"]);
	});

	it("counts an event the config disables as handled — no api.* stand-in", async () => {
		setAuditConfigForTesting({
			...auditConfig,
			events: { ...auditConfig.events, "org.member.removed": false },
		});
		const viaHook = base
			.route({ method: "POST" })
			.use(audited.delegated("org.member.removed", "organizationHooks"))
			.handler(async () => {
				await audit.record("org.member.removed", { organizationId: "o1" });
				return { ok: true };
			});
		await call(viaHook, undefined, {
			context: user,
			path: ["organizations", "removeMember"],
		});
		await flushAuditLogs();
		expect(written).toEqual([]);
	});

	it("tracks each call on its own — a parallel call's event does not count", async () => {
		const recordsSlowly = base
			.route({ method: "POST" })
			.use(audited.delegated("org.member.removed", "organizationHooks"))
			.handler(async () => {
				await new Promise((resolve) => setTimeout(resolve, 5));
				await audit.record("org.member.removed", { organizationId: "o1" });
				return { ok: true };
			});
		const forgets = base
			.route({ method: "POST" })
			.use(audited.delegated("api_key.revoked", "handler"))
			.handler(async () => {
				await new Promise((resolve) => setTimeout(resolve, 10));
				return { ok: true };
			});
		await Promise.all([
			call(recordsSlowly, undefined, {
				context: user,
				path: ["organizations", "removeMember"],
			}),
			call(forgets, undefined, { context: user, path: ["apiKeys", "revoke"] }),
		]);
		await flushAuditLogs();
		expect(written.map((e) => e.eventId).sort()).toEqual([
			"api.apiKeys.revoke",
			"org.member.removed",
		]);
	});
});

/**
 * Regression (#2): every refused call wrote a row before any rate limit —
 * one caller could flood the log (and the write queue).
 */
describe("auditCapture (denied flood)", () => {
	const forbidden = base.route({ method: "POST" }).handler(() => {
		throw new ORPCError("FORBIDDEN");
	});

	it("throttles denied rows per caller", async () => {
		const flooder: Ctx = { session: { user: { id: "flooder" } }, apiKey: null };
		const other: Ctx = { session: { user: { id: "other" } }, apiKey: null };
		for (let i = 0; i < 25; i++) {
			await call(forbidden, undefined, {
				context: flooder,
				path: ["projects", "delete"],
			}).catch(() => {});
		}
		await call(forbidden, undefined, {
			context: other,
			path: ["projects", "delete"],
		}).catch(() => {});
		await flushAuditLogs();
		const byFlooder = written.filter((e) => e.userId === "flooder");
		expect(byFlooder.length).toBeGreaterThan(0);
		expect(byFlooder.length).toBeLessThanOrEqual(10);
		expect(written.filter((e) => e.userId === "other")).toHaveLength(1);
	});
});
