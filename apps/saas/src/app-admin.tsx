import type {
	AppAdminOrganizationSection,
	AppAdminUserSection,
} from "./modules/app/admin/admin-sections";

/**
 * App-owned — the kit never changes this file's content after release;
 * fill it for your app.
 *
 * Extra tabs on the system-admin user / organization detail pages, after the
 * kit tabs. `key` must be unique (a collision throws); `titleKey` is under
 * `admin.sections.*`. Load data via your own `systemAdminProcedure` — this
 * registry only renders UI.
 *
 * ```tsx
 * export const appAdminUserSections: readonly AppAdminUserSection[] = [
 *   { key: "tickets", titleKey: "tickets", Component: UserTickets },
 * ];
 * ```
 */
export const appAdminUserSections: readonly AppAdminUserSection[] = [];

export const appAdminOrganizationSections: readonly AppAdminOrganizationSection[] =
	[];
