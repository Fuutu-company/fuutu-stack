"use client";

import { Alert, AlertDescription, AlertTitle, Button } from "@fuutu/ui";
import { Wallet } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { AiCreditsRefusal } from "@/lib/api-error";

/** An admin's member cap can't be raised by buying; "Top up" only for those who may buy. */
export function ChatCreditsAlert({
	refusal,
	creditsHref,
	canTopUp,
}: {
	refusal: AiCreditsRefusal;
	creditsHref: string;
	canTopUp: boolean;
}) {
	const t = useTranslations("chat");
	const showTopUp = canTopUp && refusal.reason !== "memberLimit";
	const title =
		refusal.reason === "memberLimit"
			? t("errors.memberLimitTitle")
			: refusal.reason === "insufficient"
				? t("errors.insufficientTitle")
				: t("errors.creditsTitle");
	const description =
		refusal.reason === "memberLimit"
			? t("errors.memberLimit")
			: refusal.reason === "insufficient"
				? t("errors.insufficient", {
						required: refusal.required ?? 0,
						remaining: refusal.remaining ?? 0,
					})
				: canTopUp
					? t("creditsExhausted")
					: t("errors.creditsExhaustedAskAdmin");

	return (
		<Alert data-testid="chat-credits-alert" data-reason={refusal.reason}>
			<Wallet className="size-4" />
			<AlertTitle>{title}</AlertTitle>
			<AlertDescription className="flex flex-col gap-3">
				<span>{description}</span>
				{refusal.reason === "insufficient" && !canTopUp ? (
					<span>{t("errors.askAdminToTopUp")}</span>
				) : null}
				{showTopUp ? (
					<Button asChild className="self-start" size="sm">
						<Link href={creditsHref}>{t("errors.creditsAction")}</Link>
					</Button>
				) : null}
			</AlertDescription>
		</Alert>
	);
}
