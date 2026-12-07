"use client";

import { useEffect, useRef, useState } from "react";
import type { ButtonStatus } from "../components/button";
import { BUTTON_SUCCESS_MS, shouldFlashSuccess } from "../lib/motion";

/**
 * "pending", then "success" for 1.2s when `pending` ends with `succeeded`, else "idle".
 * A dialog that closes on success can pass `succeeded: false`.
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
