// Better Auth stores role lists comma-separated. Internal, not re-exported from `@fuutu/db`.
export const roleListMatches = (role: string) => ({
	OR: [
		{ role: { equals: role } },
		{ role: { startsWith: `${role},` } },
		{ role: { endsWith: `,${role}` } },
		{ role: { contains: `,${role},` } },
	],
});

export const roleListIncludes = (
	list: string | null | undefined,
	role: string,
): boolean =>
	(list ?? "")
		.split(",")
		.map((part) => part.trim())
		.includes(role);
