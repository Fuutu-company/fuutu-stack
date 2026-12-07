import type { AppMainNavItem } from "./modules/app/components/nav-config";

/**
 * App-owned — the kit never changes this file's content after release;
 * fill it for your app.
 *
 * Top-level sidebar items (Platform group), merged by `getMainItems`.
 * One target: `segment` (scoped like kit items), `orgSegment` (org only) or
 * `href`. `titleKey` must be unique; `permission` is checked against the org
 * role. The sidebar is a convenience only — pages still enforce access.
 *
 * ```ts
 * import { Bot } from "lucide-react";
 * export const appMainNavItems: AppMainNavItem[] = [
 *   { titleKey: "agents", icon: Bot, orgSegment: "agents", after: "dashboard" },
 * ];
 * ```
 */
export const appMainNavItems: AppMainNavItem[] = [];
