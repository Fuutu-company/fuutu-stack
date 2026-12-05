"use client";

import {
	auditSentenceValues,
	canonicalAuditEventId,
	missingSentenceParams,
} from "@fuutu/logs";
import { Button } from "@fuutu/ui";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { AuditOutcome } from "./audit-event";

type Change = { from: unknown; to: unknown };

/** What `AuditEntry` reads of a log row (`toAuditLogView`). */
export type AuditEntryRow = {
	eventId: string;
	outcome: string;
	actorType: string | null;
	user: { id: string; email: string; name: string | null } | null;
	target: {
		type: string;
		id: string | null;
		label: string | null;
		/** A user target who is no longer a member of the reading organization. */
		former?: boolean;
	} | null;
	targetEmail?: string | null;
	details: Record<string, unknown>;
	changes: Record<string, Change> | null;
};

/** `audit.<group>.<event id, dots as underscores>` (legacy ids as their catalog id). */
const eventKey = (eventId: string) =>
	canonicalAuditEventId(eventId).replaceAll(".", "_");

/** The actor as a sentence names it: the user, else the kind of actor. */
function useActorName(row: AuditEntryRow): string {
	const t = useTranslations("audit");
	if (row.user) return row.user.name ?? row.user.email;
	const type = row.actorType ?? "system";
	return t.has(`actorTypes.${type}`)
		? t(`actorTypes.${type}`)
		: t("view.unknownActor");
}

/**
 * One audit event as people read it: a sentence ("Anna invited
 * bob@example.com as Member") from `audit.sentences.<id>`, else the
 * event's label, the stable id below it, its outcome when not a success,
 * and — when the row has any — an expandable view of target, details and
 * before/after values.
 */
export function AuditEntry({ row }: { row: AuditEntryRow }) {
	const t = useTranslations("audit");
	const actor = useActorName(row);
	const [open, setOpen] = useState(false);
	const panelId = useId();
	const key = eventKey(row.eventId);
	const values = auditSentenceValues({
		details: row.details,
		changes: row.changes,
		actor,
		target:
			row.target?.label ?? (row.target?.former ? t("view.formerMember") : null),
	});
	// The full sentence when the row has everything it names; else the
	// neutral short one ("Anna sent an invitation") — never "unknown".
	const sentenceKey = [`sentences.${key}`, `sentencesShort.${key}`]
		.filter((id) => t.has(id))
		.find(
			(id) => missingSentenceParams(String(t.raw(id)), values).length === 0,
		);
	const label = t.has(`events.${key}`) ? t(`events.${key}`) : null;
	const hasDetails =
		!!row.target ||
		Object.keys(row.details).length > 0 ||
		Object.keys(row.changes ?? {}).length > 0;
	const sentence = sentenceKey ? t(sentenceKey, values) : null;
	const title = sentence ?? label;

	return (
		<span className="grid gap-1" data-testid="audit-entry">
			<span className="flex flex-wrap items-center gap-2">
				<span
					className={title ? "font-medium" : "font-mono text-xs"}
					data-testid="audit-entry-summary"
				>
					{title ?? row.eventId}
				</span>
				<AuditOutcome outcome={row.outcome} />
			</span>
			<span className="flex flex-wrap items-center gap-2">
				{title ? (
					<span className="font-mono text-muted-foreground text-xs">
						{row.eventId}
					</span>
				) : null}
				{hasDetails ? (
					<Button
						type="button"
						variant="ghost"
						size="xs"
						className="-ml-2 text-muted-foreground"
						aria-expanded={open}
						aria-controls={panelId}
						onClick={() => setOpen((value) => !value)}
						data-testid="audit-entry-toggle"
					>
						{open ? t("view.hideDetails") : t("view.showDetails")}
						{open ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
					</Button>
				) : null}
			</span>
			{open ? (
				<span id={panelId} className="block">
					<AuditEntryDetails row={row} />
				</span>
			) : null}
		</span>
	);
}

/** Target, details and before/after values as a definition list. */
function AuditEntryDetails({ row }: { row: AuditEntryRow }) {
	const t = useTranslations("audit");
	const format = useFormatter();
	const fieldLabel = (field: string) =>
		t.has(`fields.${field}`) ? t(`fields.${field}`) : field;
	const value = (raw: unknown): string => {
		if (raw === null || raw === undefined || raw === "")
			return t("view.emptyValue");
		if (typeof raw === "boolean") return raw ? t("view.yes") : t("view.no");
		if (Array.isArray(raw)) return raw.map((v) => value(v)).join(", ");
		if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}T/.test(raw)) {
			const date = new Date(raw);
			if (!Number.isNaN(date.getTime()))
				return format.dateTime(date, {
					dateStyle: "medium",
					timeStyle: "short",
				});
		}
		if (typeof raw === "object") return JSON.stringify(raw);
		return String(raw);
	};
	const targetType = row.target
		? t.has(`targetTypes.${row.target.type}`)
			? t(`targetTypes.${row.target.type}`)
			: row.target.type
		: null;
	const term = "text-muted-foreground";
	const desc = "min-w-0 break-words";

	return (
		<dl
			className="mt-1 grid grid-cols-1 gap-x-4 gap-y-1 rounded-lg border bg-muted/40 p-3 text-xs sm:grid-cols-[minmax(6rem,auto)_1fr]"
			data-testid="audit-entry-details"
		>
			{row.target ? (
				<>
					<dt className={term}>{t("view.target")}</dt>
					<dd className={desc}>
						{targetType}
						{row.target.label ? `: ${row.target.label}` : ""}
						{row.targetEmail && row.targetEmail !== row.target.label
							? ` (${row.targetEmail})`
							: ""}
						{row.target.id ? (
							<span className="block break-all font-mono text-muted-foreground">
								{row.target.id}
							</span>
						) : null}
					</dd>
				</>
			) : null}
			{Object.entries(row.changes ?? {}).map(([field, change]) => (
				<FragmentRow
					key={`change-${field}`}
					term={fieldLabel(field)}
					termClass={term}
					descClass={desc}
					value={t("view.changed", {
						from: value(change.from),
						to: value(change.to),
					})}
				/>
			))}
			{Object.entries(row.details).map(([field, raw]) => (
				<FragmentRow
					key={`detail-${field}`}
					term={fieldLabel(field)}
					termClass={term}
					descClass={desc}
					value={value(raw)}
				/>
			))}
		</dl>
	);
}

function FragmentRow({
	term,
	value,
	termClass,
	descClass,
}: {
	term: string;
	value: string;
	termClass: string;
	descClass: string;
}) {
	return (
		<>
			<dt className={termClass}>{term}</dt>
			<dd className={descClass}>{value}</dd>
		</>
	);
}
