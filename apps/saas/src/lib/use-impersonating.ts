"use client";

import { authClient } from "@fuutu/auth/client";

/** True while support acts as this user; refused actions disable up front. */
export function useImpersonating(): boolean {
	const { data } = authClient.useSession();
	return Boolean(data?.session.impersonatedBy);
}
