import { readFileSync } from "node:fs";
import { join } from "node:path";
import { allAuditEvents } from "@fuutu/logs";
import { describe, expect, it } from "vitest";
import { getAllLocales } from "../../../i18n/lib/locale-utils";
import { auditFeedItem } from "../modules/dashboard/feed";

/**
 * QA B11 (and its lead pass): "Happening now" falls back to "… performed an
 * action" (`feed.kinds.auditOther`) only when an audit item carries no
 * `audit` or the catalog has no words for the event — the dashboard tells
 * `audit.sentence(…) ?? audit.label(eventId)` (happening-now.tsx). So every
 * catalogued event, the app's own included (`app-audit-events.ts`), must
 * reach the feed with its `audit` data and have an event name (the label)
 * and a sentence in every enabled locale.
 */

const TRANSLATIONS = join(import.meta.dirname, "../../../i18n/translations");

type AuditMessages = {
	audit: {
		events: Record<string, string>;
		sentences?: Record<string, string>;
		sentencesShort?: Record<string, string>;
	};
};

const auditMessages = (locale: string): AuditMessages =>
	JSON.parse(
		readFileSync(join(TRANSLATIONS, locale, "saas/audit.json"), "utf8"),
	) as AuditMessages;

const key = (id: string) => id.replaceAll(".", "_");

// Prefix families (`admin.*`, `api.*`, `system.*`) are no single event: they
// catch what has no entry of its own (`api.*`: an API mutation without its
// own event) and are told generically on purpose.
const events = allAuditEvents()
	.map((event) => event.id)
	.filter((id) => !id.endsWith("*"));

describe("every catalogued audit event reads as itself in the dashboard feed", () => {
	it("finds the catalog", () => {
		expect(events.length).toBeGreaterThan(10);
	});

	it.each(events)("%s reaches the feed with its audit data", (eventId) => {
		const item = auditFeedItem({
			id: "row-1",
			eventId,
			createdAt: new Date("2026-12-05T12:00:00Z"),
			actorType: "user",
			user: { id: "user-1", email: "qa@example.com", name: "Qa Tester" },
			target: null,
			targetEmail: null,
			details: {},
			changes: null,
		});
		expect(item.audit?.eventId).toBe(eventId);
	});

	for (const locale of getAllLocales()) {
		const messages = auditMessages(locale).audit;
		it.each(events)(`${locale}: %s has an event name and a sentence`, (id) => {
			expect(messages.events[key(id)], "audit.events").toBeTruthy();
			expect(
				messages.sentencesShort?.[key(id)] ?? messages.sentences?.[key(id)],
				"audit.sentencesShort / audit.sentences",
			).toBeTruthy();
		});
	}
});
