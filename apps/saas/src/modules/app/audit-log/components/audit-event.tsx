"use client";

import { Badge } from "@fuutu/ui";
import { CircleSlash, CircleX } from "lucide-react";
import { useTranslations } from "next-intl";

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
