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

/** Label for a raw Better Auth org role: kit roles by kit key, app roles by `organizations.settings.roles.<name>`, else as stored. */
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
