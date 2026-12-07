import type { ComponentType } from "react";

/** Extra tab on `/admin/users/[id]` — see `app-admin.tsx`. */
export interface AppAdminUserSection {
	key: string;
	/** i18n key under `admin.sections.*`. */
	titleKey: string;
	Component: ComponentType<{ userId: string }>;
}

/** Extra tab on `/admin/organizations/[id]` — see `app-admin.tsx`. */
export interface AppAdminOrganizationSection {
	key: string;
	/** i18n key under `admin.sections.*`. */
	titleKey: string;
	Component: ComponentType<{ organizationId: string }>;
}

export const KIT_USER_TAB_KEYS = [
	"overview",
	"sessions",
	"organizations",
	"billing",
	"apiKeys",
	"activity",
] as const;

export const KIT_ORGANIZATION_TAB_KEYS = [
	"members",
	"invitations",
	"billing",
	"apiKeys",
	"activity",
] as const;

/** Throws on a duplicate or kit key: dropping the tab would hide it silently. */
export function resolveAdminSections<T extends { key: string }>(
	kitKeys: readonly string[],
	appSections: readonly T[],
): readonly T[] {
	const seen = new Set<string>(kitKeys);
	for (const { key } of appSections) {
		if (seen.has(key)) {
			throw new Error(`Admin detail sections: duplicate key "${key}"`);
		}
		seen.add(key);
	}
	return appSections;
}
