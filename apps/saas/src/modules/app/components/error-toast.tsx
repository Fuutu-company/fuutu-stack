"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { toast } from "sonner";

/** One toast per `?error=` value from a server-side auth redirect. */
export function ErrorToast() {
	const t = useTranslations();
	const searchParams = useSearchParams();
	const shown = useRef<string | null>(null);
	const error = searchParams.get("error");

	useEffect(() => {
		if (!error || shown.current === error) return;
		shown.current = error;
		if (error === "forbidden") {
			toast.error(t("common.errors.forbidden"));
		} else if (error === "org-access-lost") {
			toast.error(t("common.errors.orgAccessLost"));
		}
	}, [error, t]);

	return null;
}
