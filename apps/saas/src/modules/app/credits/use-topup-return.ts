"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { toast } from "sonner";

/** Query flag the top-up checkout's success URL carries back to the page. */
export const TOPUP_RETURN_PARAM = "topup";
const TOPUP_RETURN_SUCCESS = "success";

/** Credits arrive by webhook — reload once more after it had time to land. */
const WEBHOOK_GRACE_MS = 4000;

/** The current page with the success flag — the checkout returns here. */
export function topupSuccessUrl(): string {
	const url = new URL(window.location.href);
	url.searchParams.set(TOPUP_RETURN_PARAM, TOPUP_RETURN_SUCCESS);
	return `${url.pathname}${url.search}`;
}

/** The current page without the flag — a cancelled checkout returns here. */
export function topupCancelUrl(): string {
	const url = new URL(window.location.href);
	url.searchParams.delete(TOPUP_RETURN_PARAM);
	return `${url.pathname}${url.search}`;
}

/**
 * On return from a successful top-up checkout: shows a success toast,
 * reloads the balances once the webhook had time to grant the credits and
 * removes the flag from the URL (a reload must not toast again).
 */
export function useTopupReturn(refresh: () => void): void {
	const t = useTranslations("credits.topup");
	const refreshRef = useRef(refresh);
	refreshRef.current = refresh;
	// Survive StrictMode's effect re-run: the flag is read and stripped once,
	// the toast shown once, the delayed refresh re-armed after the cleanup.
	const returnedRef = useRef<boolean | null>(null);
	const toastedRef = useRef(false);

	useEffect(() => {
		if (returnedRef.current === null) {
			const url = new URL(window.location.href);
			returnedRef.current =
				url.searchParams.get(TOPUP_RETURN_PARAM) === TOPUP_RETURN_SUCCESS;
			if (returnedRef.current) {
				url.searchParams.delete(TOPUP_RETURN_PARAM);
				window.history.replaceState(
					window.history.state,
					"",
					`${url.pathname}${url.search}${url.hash}`,
				);
			}
		}
		if (!returnedRef.current) return;
		if (!toastedRef.current) {
			toastedRef.current = true;
			toast.success(t("success"));
		}
		const timer = window.setTimeout(
			() => refreshRef.current(),
			WEBHOOK_GRACE_MS,
		);
		return () => window.clearTimeout(timer);
	}, [t]);
}
