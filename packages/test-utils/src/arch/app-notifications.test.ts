import { describe, expect, it } from "vitest";

/**
 * Pure view logic of the notification bell
 * (`apps/saas/src/modules/app/notifications/lib/notification-view.ts`):
 * link safety, kind → area/icon, today/earlier grouping and the optimistic
 * cache patches behind mark read/unread, mark all and dismiss.
 */
const view = await import(
	"../../../../apps/saas/src/modules/app/notifications/lib/notification-view"
);

const n = (id: string, createdAt: Date, readAt: Date | null = null) => ({
	id,
	createdAt,
	readAt,
});

describe("notificationHref", () => {
	it("follows a relative app path from data.href", () => {
		expect(view.notificationHref({ href: "/settings?tab=security" })).toBe(
			"/settings?tab=security",
		);
	});

	it.each([
		["absolute URL", { href: "https://evil.example/x" }],
		["protocol-relative", { href: "//evil.example" }],
		["backslash trick", { href: "/\\evil.example" }],
		["javascript: URL", { href: "javascript:alert(1)" }],
		["non-string", { href: 42 }],
		["no href", { invoiceId: "inv_1" }],
		["array", ["/x"]],
		["null", null],
	])("returns null for %s", (_label, data) => {
		expect(view.notificationHref(data)).toBeNull();
	});
});

describe("notificationKind", () => {
	it("maps product kinds to their area", () => {
		expect(view.notificationKind("billing").area).toBe("billing");
		expect(view.notificationKind("auth").area).toBe("users");
		expect(view.notificationKind("org").area).toBe("users");
		expect(view.notificationKind("webhook").area).toBe("api");
		expect(view.notificationKind("ai").area).toBe("ai");
	});

	it("keeps system and status kinds neutral, errors destructive", () => {
		expect(view.notificationKind("system").area).toBeNull();
		expect(view.notificationKind("error").tone).toBe("destructive");
	});

	it("falls back for unknown and prototype keys", () => {
		expect(view.notificationKind("something-new").key).toBe("other");
		expect(view.notificationKind("toString").key).toBe("other");
	});
});

describe("groupByDay", () => {
	it("splits at local midnight, keeping order", () => {
		const now = new Date(2026, 11, 4, 10, 0);
		const items = [
			n("a", new Date(2026, 11, 4, 9, 0)),
			n("b", new Date(2026, 11, 4, 0, 0)),
			n("c", new Date(2026, 11, 3, 23, 59)),
		];
		const { today, earlier } = view.groupByDay(items, now);
		expect(today.map((i) => i.id)).toEqual(["a", "b"]);
		expect(earlier.map((i) => i.id)).toEqual(["c"]);
	});
});

describe("optimistic cache patches", () => {
	const t0 = new Date(2026, 11, 4);
	const data = {
		pages: [
			{ items: [n("a", t0), n("b", t0, t0)] },
			{ items: [n("b", t0, t0), n("c", t0)] },
		],
		pageParams: [1, 2],
	};

	it("patchNotification updates the item on every page", () => {
		const next = view.patchNotification(data, "b", { readAt: null });
		expect(
			next?.pages.flatMap((p) => p.items.filter((i) => i.id === "b")),
		).toEqual([n("b", t0), n("b", t0)]);
		expect(data.pages[0]?.items[1]?.readAt).toBe(t0);
	});

	it("markAllLoadedRead marks only unread items", () => {
		const at = new Date(2026, 11, 5);
		const next = view.markAllLoadedRead(data, at);
		expect(next?.pages[0]?.items.map((i) => i.readAt)).toEqual([at, t0]);
	});

	it("removeNotification drops the item everywhere", () => {
		const next = view.removeNotification(data, "b");
		expect(view.flattenNotifications(next).map((i) => i.id)).toEqual([
			"a",
			"c",
		]);
	});

	it("flattenNotifications de-duplicates items that shifted pages", () => {
		expect(view.flattenNotifications(data).map((i) => i.id)).toEqual([
			"a",
			"b",
			"c",
		]);
	});

	it("leaves an empty cache untouched", () => {
		expect(view.patchNotification(undefined, "a", {})).toBeUndefined();
		expect(view.flattenNotifications(undefined)).toEqual([]);
	});
});
