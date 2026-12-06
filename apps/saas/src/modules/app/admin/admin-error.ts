import { ORPCError } from "@orpc/client";

export type AdminErrorKey =
	| "forbidden"
	| "conflict"
	| "notFound"
	| "rateLimited"
	| "invalid"
	| "paymentProvider"
	| "generic";

/**
 * Maps an API error to a `admin.errors.*` translation key. Server messages
 * are English and technical — the UI shows its own localized, generic text.
 */
export function adminErrorKey(err: unknown): AdminErrorKey {
	if (!(err instanceof ORPCError)) return "generic";
	switch (err.code) {
		case "FORBIDDEN":
		case "UNAUTHORIZED":
			return "forbidden";
		case "CONFLICT":
			return "conflict";
		case "NOT_FOUND":
			return "notFound";
		case "TOO_MANY_REQUESTS":
			return "rateLimited";
		case "BAD_REQUEST":
			return "invalid";
		case "BAD_GATEWAY":
			return "paymentProvider";
		default:
			return "generic";
	}
}

/**
 * The organizations a user owns alone, from the CONFLICT the user delete
 * answers for a sole owner (`data.organizations`) — null for any other
 * error. The dialog names them instead of the generic conflict (QA N8).
 */
export function soleOwnedOrganizationNames(err: unknown): string[] | null {
	if (!(err instanceof ORPCError) || err.code !== "CONFLICT") return null;
	const organizations = (err.data as { organizations?: unknown } | undefined)
		?.organizations;
	if (!Array.isArray(organizations) || organizations.length === 0) return null;
	const names = organizations
		.map((org: { name?: unknown; slug?: unknown }) =>
			typeof org?.name === "string" && org.name
				? org.name
				: typeof org?.slug === "string"
					? org.slug
					: null,
		)
		.filter((name): name is string => name !== null);
	return names.length > 0 ? names : null;
}
