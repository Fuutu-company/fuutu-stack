"use client";

import { useCallback, useEffect, useState } from "react";
import { MOTION_STORAGE_KEY } from "../lib/motion";

/**
 * The app-wide motion switch: `false` puts `data-motion="off"` on <html>,
 * which zeroes every motion token (see motion.css) — for comparing with and
 * without motion, and for users who want it off regardless of their OS
 * setting. Persisted per browser. Mount `useMotionPreference()` once near
 * the root (the Providers) so the choice applies after a reload.
 */
export function useMotionPreference(): [boolean, (on: boolean) => void] {
	const [on, setOnState] = useState(true);

	useEffect(() => {
		let stored: string | null = null;
		try {
			stored = localStorage.getItem(MOTION_STORAGE_KEY);
		} catch {
			// storage blocked — keep motion on
		}
		const enabled = stored !== "off";
		setOnState(enabled);
		applyMotion(enabled);
	}, []);

	const setOn = useCallback((next: boolean) => {
		setOnState(next);
		applyMotion(next);
		try {
			if (next) localStorage.removeItem(MOTION_STORAGE_KEY);
			else localStorage.setItem(MOTION_STORAGE_KEY, "off");
		} catch {
			// storage blocked — the switch still works for this page view
		}
	}, []);

	return [on, setOn];
}

function applyMotion(on: boolean) {
	if (on) delete document.documentElement.dataset.motion;
	else document.documentElement.dataset.motion = "off";
}
