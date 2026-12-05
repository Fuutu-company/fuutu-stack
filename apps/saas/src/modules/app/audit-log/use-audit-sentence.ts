import {
	auditSentenceValues,
	canonicalAuditEventId,
	missingSentenceParams,
} from "@fuutu/logs";
import { useTranslations } from "next-intl";

type Change = { from: unknown; to: unknown };

/** What an audit event's sentence is made of — a log row or a feed item. */
export type AuditSentenceSource = {
	eventId: string;
	/** The acting user's display name; `null` → the kind of actor. */
	actorName: string | null;
	actorType: string | null;
	/** `former`: a user who is no longer a member of the organization. */
	target: { label: string | null; former?: boolean } | null;
	details: Record<string, unknown>;
	changes: Record<string, Change> | null;
};

/** `audit.<group>.<event id, dots as underscores>` (legacy ids as their catalog id). */
const eventKey = (eventId: string) =>
	canonicalAuditEventId(eventId).replaceAll(".", "_");

/**
 * One way to tell an audit event, shared by the audit log and the
 * dashboard feed: `sentence` is the full sentence ("Anna invited
 * bob@example.com as Member", `audit.sentences.<id>`) when the source has
 * everything it names, else the neutral short one ("Anna sent an
 * invitation") — never "unknown"; `null` when the catalog has no words for
 * the event. `targetName` names a target the way both views do.
 */
export function useAuditSentence() {
	const t = useTranslations("audit");

	const targetName = (target: AuditSentenceSource["target"]): string | null =>
		target?.label ?? (target?.former ? t("view.formerMember") : null);

	const actorName = (source: AuditSentenceSource): string => {
		if (source.actorName) return source.actorName;
		const type = source.actorType ?? "system";
		return t.has(`actorTypes.${type}`)
			? t(`actorTypes.${type}`)
			: t("view.unknownActor");
	};

	const sentence = (source: AuditSentenceSource): string | null => {
		const key = eventKey(source.eventId);
		const values = auditSentenceValues({
			details: source.details,
			changes: source.changes,
			actor: actorName(source),
			target: targetName(source.target),
		});
		const id = [`sentences.${key}`, `sentencesShort.${key}`]
			.filter((candidate) => t.has(candidate))
			.find(
				(candidate) =>
					missingSentenceParams(String(t.raw(candidate)), values).length === 0,
			);
		return id ? t(id, values) : null;
	};

	/** The event's name ("Member removed"), or `null` for an uncatalogued id. */
	const label = (eventId: string): string | null => {
		const key = eventKey(eventId);
		return t.has(`events.${key}`) ? t(`events.${key}`) : null;
	};

	return { sentence, label, targetName };
}
