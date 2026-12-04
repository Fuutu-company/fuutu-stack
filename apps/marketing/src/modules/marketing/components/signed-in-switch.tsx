"use client";

import type { ReactNode } from "react";
import { useSignedInHint } from "@/lib/signed-in-hint";

/**
 * Renders `signedIn` instead of `children` for visitors with the app's
 * signed-in hint cookie — after hydration, so server and client HTML match.
 */
export function SignedInSwitch({
	signedIn,
	children,
}: {
	signedIn: ReactNode;
	children: ReactNode;
}) {
	return useSignedInHint() ? signedIn : children;
}
