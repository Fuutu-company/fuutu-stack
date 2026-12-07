import {
	auditSentenceValues,
	canonicalAuditEventId,
	missingSentenceParams,
} from "@fuutu/logs";
import { useTranslations } from "next-intl";

type Change = { from: unknown; to: unknown };

export type AuditSentenceSource = {
	eventId: string;
	actorName: string | null;
	actorType: string | null;
	target: { label: string | null; former?: boolean } | null;
	details: Record<string, unknown>;
	changes: Record<string, Change> | null;
};

/** Legacy ids map to their catalog id. */
const eventKey = (eventId: string) =>
	canonicalAuditEventId(eventId).replaceAll(".", "_");

/**
 * Shared by the audit log and the dashboard feed: the full sentence when the
 * source has everything it names, else the short one; null if uncatalogued.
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

	const label = (eventId: string): string | null => {
		const key = eventKey(eventId);
		return t.has(`events.${key}`) ? t(`events.${key}`) : null;
	};

	return { sentence, label, targetName };
}
