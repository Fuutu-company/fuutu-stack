import { ADMIN_HOME } from "@app/components/nav-config";
import { redirect } from "next/navigation";

/**
 * A route handler, not a page, so the redirect is a real 307 (a page under
 * `loading.tsx` streams 200). The target's layout enforces access.
 */
export function GET(): never {
	redirect(ADMIN_HOME);
}
