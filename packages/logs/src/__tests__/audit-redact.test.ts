import { describe, expect, it } from "vitest";
import {
	anonymizeEvent,
	hashAuditIdentifier,
	redactMetadata,
	truncateIp,
} from "../audit-redact";

const limits = { maxStringLength: 10, maxMetadataBytes: 200 };

describe("redactMetadata", () => {
	it("keeps only the event's allowed keys", () => {
		const { metadata, dropped } = redactMetadata(
			{ role: "admin", email: "a@b.c" },
			{ metadata: ["role"] },
			limits,
		);
		expect(metadata).toEqual({ role: "admin" });
		expect(dropped).toEqual(["email"]);
	});

	it("drops secret-looking keys even when an event allows any key", () => {
		const { metadata } = redactMetadata(
			{ apiKey: "sk_1", sessionToken: "s", password: "p", ok: 1 },
			{},
			limits,
		);
		expect(metadata).toEqual({ ok: 1 });
	});

	it("drops nested secret-looking keys and cuts long strings", () => {
		const { metadata } = redactMetadata(
			{ nested: { token: "t", name: "abcdefghijklmnop" } },
			{},
			limits,
		);
		expect(metadata).toEqual({ nested: { name: "abcdefghij…" } });
	});

	it("replaces oversized metadata", () => {
		const big = Object.fromEntries(
			Array.from({ length: 40 }, (_, i) => [`k${i}`, "0123456789"]),
		);
		expect(redactMetadata(big, {}, limits).metadata).toEqual({
			truncated: true,
		});
	});

	it("returns undefined for empty metadata", () => {
		expect(redactMetadata({}, {}, limits).metadata).toBeUndefined();
	});
});

describe("truncateIp", () => {
	it("keeps /24 of IPv4 and /48 of IPv6", () => {
		expect(truncateIp("203.0.113.77")).toBe("203.0.113.0");
		expect(truncateIp("2001:db8:85a3:8d3:1319:8a2e:370:7348")).toBe(
			"2001:db8:85a3::",
		);
	});
});

describe("hashAuditIdentifier", () => {
	it("is stable, keyed and not the input", async () => {
		const a = await hashAuditIdentifier("user-1");
		expect(a).toMatch(/^[0-9a-f]{32}$/);
		expect(await hashAuditIdentifier("user-1")).toBe(a);
		expect(await hashAuditIdentifier("user-2")).not.toBe(a);
	});
});

describe("anonymizeEvent", () => {
	const event = {
		action: "org.member.removed",
		userId: "user-1",
		ip: "203.0.113.77",
		userAgent: "Mozilla/5.0",
	};

	it("pseudonymizes the actor and drops ip and user agent", async () => {
		const out = await anonymizeEvent(event, {
			actor: true,
			ip: "none",
			userAgent: false,
		});
		expect(out.userId).toBeNull();
		expect(out.actorId).toMatch(/^anon_[0-9a-f]{32}$/);
		expect(out.ip).toBeNull();
		expect(out.userAgent).toBeNull();
	});

	it("truncates the ip only", async () => {
		const out = await anonymizeEvent(event, {
			actor: false,
			ip: "truncated",
			userAgent: true,
		});
		expect(out).toMatchObject({
			userId: "user-1",
			ip: "203.0.113.0",
			userAgent: "Mozilla/5.0",
		});
	});
});
