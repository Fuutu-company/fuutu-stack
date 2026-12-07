export const CRUD_ACTIONS = ["view", "create", "update", "delete"] as const;
export type CrudAction = (typeof CRUD_ACTIONS)[number];

// Flat or nested (e.g. `{ BILLING: { EXPORT: "export:billing" } }`).
const CUSTOM_PERMISSIONS = {
	USE_AI: "use:ai",
	VIEW_ADMIN: "view:admin",
	INVITE_MEMBER: "invite:member",
	REMOVE_MEMBER: "remove:member",
	IMPERSONATE_USER: "impersonate:user",
	// Org settings sections: who sees a section (nav + route guard); its data still needs the domain permissions.
	// `API_KEYS` and `CREDITS` also widen reads to the whole org (every member's keys, credit events and pool).
	ORG_SETTINGS: {
		GENERAL: "view:org-settings-general",
		MEMBERS: "view:org-settings-members",
		BILLING: "view:org-settings-billing",
		CREDITS: "view:org-settings-credits",
		API_KEYS: "view:org-settings-api-keys",
		WEBHOOKS: "view:org-settings-webhooks",
	},
} as const;

// Add a resource here to get its 4 CRUD permissions in PERMISSIONS.
export const CRUD_RESOURCES = [
	"api-key",
	"webhook",
	"notification",
	"chat",
	"credit",
	"storage",
	"crm",
	"activity",
	"organization",
	"user",
	"audit-log",
	"payment",
	"admin",
	"admin-organization",
	// Separate from support access, so seeing an account does not imply changing what it pays.
	"admin-billing",
] as const;

export type CrudResource = (typeof CRUD_RESOURCES)[number];

type ScreamingSnake<S extends string> = S extends `${infer A}-${infer B}`
	? `${Uppercase<A>}_${ScreamingSnake<B>}`
	: Uppercase<S>;

type CrudPermissionMap = {
	[R in CrudResource as ScreamingSnake<R>]: {
		readonly VIEW: `view:${R}`;
		readonly CREATE: `create:${R}`;
		readonly UPDATE: `update:${R}`;
		readonly DELETE: `delete:${R}`;
	};
};

type DeepPermissionValues<T> = T extends string
	? T
	: T extends Record<string, unknown>
		? DeepPermissionValues<T[keyof T]>
		: never;

function toScreamingSnake(s: string): string {
	return s.replace(/-/g, "_").toUpperCase();
}

function buildCrudPermissions(): CrudPermissionMap {
	const groups: Record<string, Record<string, string>> = {};
	for (const resource of CRUD_RESOURCES) {
		groups[toScreamingSnake(resource)] = {
			VIEW: `view:${resource}`,
			CREATE: `create:${resource}`,
			UPDATE: `update:${resource}`,
			DELETE: `delete:${resource}`,
		};
	}
	return groups as CrudPermissionMap;
}

export const PERMISSIONS = {
	...CUSTOM_PERMISSIONS,
	...buildCrudPermissions(),
};

// Every valid permission string; derived from PERMISSIONS.
export type KnownPermission = DeepPermissionValues<typeof PERMISSIONS>;

/** Returns all 4 CRUD permission strings for a resource. */
export function crud(
	resource: CrudResource,
): `${CrudAction}:${typeof resource}`[] {
	return CRUD_ACTIONS.map(
		(action) => `${action}:${resource}` as `${CrudAction}:${typeof resource}`,
	);
}
