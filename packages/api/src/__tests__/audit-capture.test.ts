import {
	type AuditEvent,
	auditConfig,
	flushAuditLogs,
	resetAuditSinks,
	resetAuditWriterForTesting,
	setAuditConfigForTesting,
	setAuditSinks,
} from "@fuutu/logs";
import { runWithAuditContext } from "@fuutu/logs/server";
import { call, ORPCError, os } from "@orpc/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
					target: (_, output) => output.id,
					metadata: (input) => ({ events: input.events, url: "secret" }),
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
			metadata: { events: ["member.added"] },
		});
		// Keys outside the event's metadata list are dropped.
		expect(written[0]?.metadata).not.toHaveProperty("url");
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
});
