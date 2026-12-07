import type { KitRoute } from "./lib/kit-routes";
import type {
	AppFooter,
	AppHeaderBrand,
	AppNavDropdown,
	AppNavDropdownItem,
	AppNavItem,
	FooterColumn,
} from "./lib/site-links";

/**
 * App-owned — the kit never changes this file's content after release;
 * fill it for your app.
 * Extra navbar items and footer
 * columns, merged into the kit links by `lib/site-links.ts`. The navbar is a
 * client component, so import only client-safe modules here.
 *
 * - `appNavItems`: top-level links, `after` a kit key or appended.
 * - `appFooterColumns`: columns appended after the kit columns.
 *
 * Labels resolve under `nav.` / `footer.` in every marketing locale; an
 * existing key throws.
 * Docs: concepts/extend-without-forking
 */
export const appNavItems: readonly AppNavItem[] = [];

export const appFooterColumns: readonly FooterColumn[] = [];

/** Items in a kit navbar dropdown `group` (`resources`), `after` an item key or appended. */
export const appNavDropdownItems: readonly AppNavDropdownItem[] = [];

/** Navbar brand: `Brand` replaces the logo mark + app name, `After` renders behind them. */
export const appHeaderBrand: AppHeaderBrand = {};

/** Top-level navbar dropdowns, `after` a nav item or dropdown key, appended when omitted. */
export const appNavDropdowns: readonly AppNavDropdown[] = [];

/** Kit navbar entries to hide by key (items, dropdown groups or dropdown items); footer links stay. */
export const appNavRemove: readonly string[] = [];

/**
 * Footer overrides: `taglineKey` for the line under the logo; `areaLine`
 * changes the bottom-row line and its area mark (`false` removes both);
 * `actions` adds footer buttons that open UI instead of navigating.
 */
export const appFooter: AppFooter = {};

/**
 * Kit pages to switch off (`pricing`, `blog`, `changelog`, `contact`): `false`
 * answers 404 and drops their links, sitemap entries and home sections. The
 * kit E2E specs read this too, so keep this file importable from Node.
 */
export const appKitRoutes: Partial<Record<KitRoute, false>> = {};
