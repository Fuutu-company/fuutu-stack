"use client";

import { useTranslations } from "next-intl";
import type { orpc } from "@/utils/orpc";

type CreditEvent = Awaited<
	ReturnType<typeof orpc.credits.history.call>
>["events"][number];

/** Reason of a manual revoke (`MANUAL_REVOKE_REASON` in `@fuutu/credits`). */
const MANUAL_REVOKE_REASON = "manual_revoke";

/**
 * What a credit history row is: its source, or for credits support granted
 * by hand (`manualBilling`) the category and the note support left.
 */
export function CreditEventLabel({ event }: { event: CreditEvent }) {
	const t = useTranslations("credits");
	const manual = event.manualGrant;
	const source = t.has(`source.${event.source}`)
		? t(`source.${event.source}`)
		: event.source;
	if (!manual) return <p className="font-medium text-sm">{source}</p>;
	const category =
		manual.category && t.has(`manualGrant.category.${manual.category}`)
			? t(`manualGrant.category.${manual.category}`)
			: t("manualGrant.category.other");
	return (
		<>
			<p className="font-medium text-sm">
				{event.reason === MANUAL_REVOKE_REASON
					? t("manualGrant.revoked", { category })
					: t("manualGrant.granted", { category })}
			</p>
			{manual.customerNote ? (
				<p className="break-words text-muted-foreground text-xs">
					{manual.customerNote}
				</p>
			) : null}
		</>
	);
}
