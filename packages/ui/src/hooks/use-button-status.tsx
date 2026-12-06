"use client";

import { useEffect, useRef, useState } from "react";
import type { ButtonStatus } from "../components/button";
import { BUTTON_SUCCESS_MS, shouldFlashSuccess } from "../lib/motion";

/**
 * Button status from the state a form already keeps:
 *
 *   const status = useButtonStatus(saving, !error);
 *   <Button type="submit" status={status} pendingLabel={t("common.saving")}>
 *
 * "pending" while `pending`; "success" for 1.2s when it turns false with
 * `succeeded` (no error); "idle" otherwise. For a dialog that closes on
 * success, `succeeded` can stay false — the check would never be seen.
 */
export function useButtonStatus(
	pending: boolean,
	succeeded = false,
): ButtonStatus {
	const [flash, setFlash] = useState(false);
	const wasPending = useRef(pending);

	useEffect(() => {
		if (shouldFlashSuccess(wasPending.current, pending, succeeded)) {
			setFlash(true);
		}
		if (pending) setFlash(false);
		wasPending.current = pending;
	}, [pending, succeeded]);

	useEffect(() => {
		if (!flash) return;
		const timer = setTimeout(() => setFlash(false), BUTTON_SUCCESS_MS);
		return () => clearTimeout(timer);
	}, [flash]);

	if (pending) return "pending";
	return flash ? "success" : "idle";
}
