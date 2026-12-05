/** A root-scoped next-intl translator (`useTranslations()` / `getTranslations()`). */
interface RoleTranslator {
	(key: string): string;
	has(key: string): boolean;
}

const KIT_ROLE_KEYS: Readonly<Record<string, string>> = {
	owner: "organizations.settings.roleOwner",
	admin: "organizations.settings.roleAdmin",
	member: "organizations.settings.roleMember",
};

/**
 * Display label for a raw Better Auth org role (`member.role`, may be
 * comma-joined): kit roles by their kit key, app roles
 * (`app-org-roles.ts`) by `organizations.settings.roles.<name>`, anything
 * else as stored. One place, so an app role never shows as its base role.
 */
export function orgRoleLabel(t: RoleTranslator, raw: string): string {
	return raw
		.split(",")
		.map((part) => part.trim())
		.filter(Boolean)
		.map((part) => {
			if (Object.hasOwn(KIT_ROLE_KEYS, part)) return t(KIT_ROLE_KEYS[part]);
			const appKey = `organizations.settings.roles.${part}`;
			return t.has(appKey) ? t(appKey) : part;
		})
		.join(", ");
}
