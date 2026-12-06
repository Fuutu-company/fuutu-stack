"use client";

import { Badge } from "@fuutu/ui";
import { useFormatter, useTranslations } from "next-intl";
import type { orpc } from "@/utils/orpc";

type CreditEvent = Awaited<
	ReturnType<typeof orpc.credits.history.call>
>["events"][number];

/** Reason of a manual revoke (`MANUAL_REVOKE_REASON` in `@fuutu/credits`). */
const MANUAL_REVOKE_REASON = "manual_revoke";

/**
 * What a credit history row is (`event.kind`): usage, the plan's monthly
 * allowance, a top-up, or for credits support granted by hand
 * (`manualBilling`) the category and the note support left.
 */
export function CreditEventLabel({ event }: { event: CreditEvent }) {
	const t = useTranslations("credits");
	const manual = event.manualGrant;
	const source = t.has(`source.${event.source}`)
		? t(`source.${event.source}`)
		: event.source;
	if (!manual) {
		const label =
			event.kind === "usage"
				? t("usage")
				: event.kind === "allowance"
					? t("recurring")
					: event.kind === "topup"
						? t("source.topup")
						: source;
		return <p className="font-medium text-sm">{label}</p>;
	}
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

/** The row's amount: negative for usage and removals, positive for grants. */
export function CreditEventAmount({ event }: { event: CreditEvent }) {
	const format = useFormatter();
	const debit = event.signedAmount < 0;
	return (
		<Badge
			variant={debit ? "secondary" : "default"}
			data-testid="credit-event-amount"
		>
			{debit ? "−" : "+"}
			{format.number(Math.abs(event.signedAmount))}
		</Badge>
	);
}
