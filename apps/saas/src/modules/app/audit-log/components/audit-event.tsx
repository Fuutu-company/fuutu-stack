"use client";

import { canonicalAuditEventId } from "@fuutu/logs";
import { Badge } from "@fuutu/ui";
import { CircleSlash, CircleX } from "lucide-react";
import { useTranslations } from "next-intl";

/**
 * i18n key of an event label: `audit.events.<id, dots as underscores>` —
 * old rows' legacy ids are labelled as their catalog id.
 */
const labelKey = (eventId: string) =>
	`events.${canonicalAuditEventId(eventId).replaceAll(".", "_")}`;

/**
 * An event as people read it — the translated label, the stable id below
 * it, and its outcome when it was not a success. Ids without a label
 * (`api.*`, `custom.*`, app events without translation) show the id.
 */
export function AuditEvent({
	eventId,
	outcome,
}: {
	eventId: string;
	outcome: string;
}) {
	const t = useTranslations("audit");
	const key = labelKey(eventId);
	const label = t.has(key) ? t(key) : null;
	return (
		<span className="grid gap-1">
			<span className="flex flex-wrap items-center gap-2">
				<span className={label ? "font-medium" : "font-mono text-xs"}>
					{label ?? eventId}
				</span>
				<AuditOutcome outcome={outcome} />
			</span>
			{label ? (
				<span className="font-mono text-muted-foreground text-xs">
					{eventId}
				</span>
			) : null}
		</span>
	);
}

/** `failure` / `denied` as a labelled badge; nothing for a success. */
export function AuditOutcome({ outcome }: { outcome: string }) {
	const t = useTranslations("audit.outcomes");
	if (outcome === "failure") {
		return (
			<Badge variant="destructive">
				<CircleX aria-hidden />
				{t("failure")}
			</Badge>
		);
	}
	if (outcome === "denied") {
		return (
			<Badge variant="outline">
				<CircleSlash aria-hidden />
				{t("denied")}
			</Badge>
		);
	}
	return null;
}

type Actor = {
	actorType: string | null;
	user: { id: string; email: string; name: string | null } | null;
};

/** The user (name, email) or, for other actors, what kind of actor it was. */
export function AuditActor({ row }: { row: Actor }) {
	const t = useTranslations("audit");
	// Rows from before the catalog have no actor type: a user, if any.
	const type = row.actorType ?? (row.user ? "user" : "system");
	const typeLabel = t.has(`actorTypes.${type}`)
		? t(`actorTypes.${type}`)
		: t("view.unknownActor");
	if (row.user) {
		return (
			<span className="grid">
				<span className="font-medium">{row.user.name ?? row.user.email}</span>
				{row.user.name ? (
					<span className="text-muted-foreground">{row.user.email}</span>
				) : null}
				{type !== "user" ? (
					<span className="text-muted-foreground">{typeLabel}</span>
				) : null}
			</span>
		);
	}
	return <span className="text-muted-foreground">{typeLabel}</span>;
}
