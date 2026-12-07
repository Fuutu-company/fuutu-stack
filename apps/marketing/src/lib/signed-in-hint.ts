"use client";

import { env } from "@fuutu/env/marketing";
import {
	hasSignedInHint,
	signedInHintCookieName,
} from "@fuutu/utils/signed-in-hint";
import { useSyncExternalStore } from "react";

/**
 * Cosmetic only (the app still checks the session). `false` during hydration
 * to avoid an SSR mismatch; re-checked on tab focus.
 */
const COOKIE_NAME = signedInHintCookieName(env.NEXT_PUBLIC_AUTH_COOKIE_PREFIX);

function subscribe(onChange: () => void): () => void {
	window.addEventListener("focus", onChange);
	document.addEventListener("visibilitychange", onChange);
	return () => {
		window.removeEventListener("focus", onChange);
		document.removeEventListener("visibilitychange", onChange);
	};
}

const getSnapshot = () => hasSignedInHint(document.cookie, COOKIE_NAME);
const getServerSnapshot = () => false;

export function useSignedInHint(): boolean {
	return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
