"use client";

import { env } from "@fuutu/env/marketing";
import {
	hasSignedInHint,
	signedInHintCookieName,
} from "@fuutu/utils/signed-in-hint";
import { useSyncExternalStore } from "react";

/**
 * Whether the app's signed-in hint cookie is present (`authConfig.signedInHint`
 * in @fuutu/auth sets it next to the session cookie). Cosmetic only — it
 * picks "Go to dashboard" over "Sign in"; the app still checks the session.
 *
 * `false` on the server and during hydration (no SSR mismatch), the cookie
 * value right after. Re-checked when the tab regains focus, so signing out
 * in the app tab updates the site on return.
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
