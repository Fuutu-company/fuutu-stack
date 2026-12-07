/**
 * Unified authorization: auth, permission, plan, subscription and limit checks in one config.
 * `organizationId` in the input makes the action org-scoped (org permission is the gate),
 * otherwise user-scoped (system permission is the gate).
 * Docs: api/protect-procedures
 */

import { auth } from "@fuutu/auth";
import { isBanActive, type UserWithRole } from "@fuutu/auth/types";
import { getOrganizationWithMembers } from "@fuutu/db";
import {
	checkLimit,
	type Entitlement,
	getPlanLimit,
	getUserEntitlement,
	type LimitKey,
	type LimitValue,
	meetsTier,
	type PlanTier,
} from "@fuutu/payments";
import type { PlanId } from "@fuutu/payments/config";
import { paymentsConfig } from "@fuutu/payments/config";
import {
	hasOrgPermission,
	hasRoleAtLeast,
	hasSystemPermission,
	type KnownPermission,
	ORG_POLICY,
	OrgAccessControl,
	type OrgRole,
	PERMISSIONS,
	SYSTEM_POLICY,
	SystemAccessControl,
	toOrgRole,
	toSystemRole,
} from "@fuutu/rbac";
import { ORPCError } from "@orpc/server";
import type { ApiKeyAuth, Context } from "../../context";

const systemAC = new SystemAccessControl(SYSTEM_POLICY);
const orgAC = new OrgAccessControl(ORG_POLICY);

export type OrgMember = {
	id?: string;
	userId: string;
	role: string;
	email?: string;
};

export type FullOrganization = NonNullable<
	Awaited<ReturnType<typeof auth.api.getFullOrganization>>
>;

/**
 * Fetches an organization: `null` when missing (Better Auth throws a 400), FORBIDDEN for a non-member.
 */
export async function getOrgOrNull(
	organizationId: string,
	headers?: Headers,
): Promise<FullOrganization | null> {
	try {
		return await auth.api.getFullOrganization({
			query: { organizationId },
			headers: headers ?? new Headers(),
		});
	} catch (e) {
		if (
			e instanceof Error &&
			e.name === "APIError" &&
			"statusCode" in e &&
			(e as { statusCode: number }).statusCode === 400
		) {
			return null;
		}
		if (
			e instanceof Error &&
			e.name === "APIError" &&
			"statusCode" in e &&
			(e as { statusCode: number }).statusCode === 403
		) {
			throw new ORPCError("FORBIDDEN", { message: "Not a member" });
		}
		throw e;
	}
}

/**
 * Resolves an organization for access checks. API-key callers have no cookie session,
 * so org and members come from the DB in the `getFullOrganization` shape.
 */
export async function resolveOrgForAccess(
	organizationId: string,
	headers: Headers | undefined,
	apiKey: Pick<ApiKeyAuth, "organizationId"> | null,
): Promise<FullOrganization | null> {
	if (apiKey) {
		const org = await getOrganizationWithMembers(organizationId);
		if (!org) return null;
		const members = org.members.map(({ user, ...member }) => ({
			...member,
			email: user.email,
		}));
		// Flattened into the getFullOrganization shape, so the cast is structural.
		return { ...org, members } as unknown as FullOrganization;
	}
	return getOrgOrNull(organizationId, headers);
}

/** Org-scoped API keys may act only on their own org; anything else fails closed. */
export function assertApiKeyOrgScope(
	apiKey: Pick<ApiKeyAuth, "organizationId"> | null,
	organizationId: string | undefined,
): void {
	if (!apiKey?.organizationId) return;
	if (apiKey.organizationId !== organizationId) {
		throw new ORPCError("FORBIDDEN", {
			message: "API key is scoped to a different organization",
		});
	}
}

export type AuthorizeContext = {
	user: UserWithRole;
	systemRole: ReturnType<typeof toSystemRole>;
	org?: FullOrganization;
	orgRole?: OrgRole;
	membership?: OrgMember;
	entitlement?: Entitlement;
	planId?: PlanId;
	planTier?: PlanTier;
};

/** The resolved entitlement's limit for `key` (free plan if none); race-safe creates re-check against it. */
export function entitledLimit(
	ctx: Pick<AuthorizeContext, "entitlement">,
	key: LimitKey,
): LimitValue {
	return ctx.entitlement
		? ctx.entitlement.limits[key]
		: getPlanLimit("free", key);
}

export type AuthorizeOptions = {
	/** Require a specific system-level permission (checked against SYSTEM_POLICY). */
	systemPermission?: KnownPermission;
	/** Reject impersonation sessions: support must never move money, mint credentials or delete/leave orgs as the user. */
	denyImpersonation?: boolean;
	/** Reject API-key callers: a leaked key must not open a portal, cancel a plan or mint keys. */
	sessionOnly?: boolean;
	/** Resolve org from input, verify membership, check org-level permission. */
	org?: {
		/** Permission to check against ORG_POLICY. Mutually exclusive with minRole. */
		permission?: KnownPermission;
		/** Minimum org role. Mutually exclusive with permission. */
		minRole?: OrgRole;
		/** Which input field contains the organizationId. Default: "organizationId". */
		idField?: string;
		/** If true, skip org check when the field is absent/undefined. */
		optional?: boolean;
	};
	/** Minimum plan tier; prefer the gated entry's tier, e.g. `FEATURE_CATALOG.api.webhooks.tier`. */
	plan?: PlanTier;
	/** Require an active paid subscription (not just free tier). */
	requireActiveSubscription?: boolean;
	/**
	 * Plan limit pre-flight check. Count and create race: race-safe creates re-check in a
	 * Serializable transaction (`createApiKeyWithinLimit`); Better Auth creates stay best-effort.
	 */
	limit?: {
		key: LimitKey;
		count: (ctx: AuthorizeContext) => Promise<number>;
	};
};

/** Throws FORBIDDEN for an impersonation session; `data.code` matches Better Auth's guard. */
export function assertNotImpersonating(
	context: Pick<Context, "session">,
): void {
	const inner = context.session?.session as
		| { impersonatedBy?: string | null }
		| undefined;
	if (inner?.impersonatedBy) {
		throw new ORPCError("FORBIDDEN", {
			message: "Not allowed while impersonating a user",
			data: { code: "IMPERSONATION_FORBIDDEN" },
		});
	}
}

/** Throws FORBIDDEN for an API-key caller (the `sessionOnly` guard). */
export function assertSessionCaller(
	context: { apiKey: Pick<ApiKeyAuth, "id"> | null },
	message = "API keys cannot perform this action",
): void {
	if (context.apiKey) {
		throw new ORPCError("FORBIDDEN", { message });
	}
}

function getInputField(input: unknown, field: string): string | undefined {
	if (!input || typeof input !== "object") return undefined;
	const val = (input as Record<string, unknown>)[field];
	return typeof val === "string" && val.length > 0 ? val : undefined;
}

/** Runs every check and returns the resolved context; used by `authProcedure`. */
export async function runAuthorize(
	options: AuthorizeOptions,
	context: Context,
	input: unknown,
): Promise<AuthorizeContext> {
	if (!context.session?.user) {
		throw new ORPCError("UNAUTHORIZED");
	}
	const user = context.session.user as UserWithRole;
	// A ban set directly in the DB or a stale session cache must not grant access.
	if (isBanActive(user)) {
		throw new ORPCError("FORBIDDEN", { message: "Account is banned" });
	}
	if (options.denyImpersonation) {
		assertNotImpersonating(context);
	}
	if (options.sessionOnly) {
		assertSessionCaller(context);
	}
	const systemRole = toSystemRole(user.role);

	const ctx: AuthorizeContext = { user, systemRole };

	const orgIdField = options.org?.idField ?? "organizationId";
	const orgId = options.org ? getInputField(input, orgIdField) : undefined;
	const isOrgScoped = orgId !== undefined;

	// Org-scoped API keys never reach user-scoped paths or another org.
	if (
		context.apiKey?.organizationId &&
		context.apiKey.organizationId !== orgId
	) {
		throw new ORPCError("FORBIDDEN", {
			message: "API key is scoped to a different organization",
		});
	}

	if (isOrgScoped) {
		const org = await resolveOrgForAccess(
			orgId,
			context.headers,
			context.apiKey,
		);
		if (!org) {
			throw new ORPCError("NOT_FOUND", { message: "Organization not found" });
		}
		const member = org.members?.find((m: OrgMember) => m.userId === user.id);
		if (!member) {
			throw new ORPCError("FORBIDDEN", { message: "Not a member" });
		}
		const orgRole = toOrgRole(member.role);
		if (options.org) {
			if (options.org.permission) {
				if (!hasOrgPermission(orgAC, orgRole, options.org.permission)) {
					throw new ORPCError("FORBIDDEN", {
						message: "Insufficient permissions",
					});
				}
			} else if (options.org.minRole) {
				if (!hasRoleAtLeast(orgRole, options.org.minRole)) {
					throw new ORPCError("FORBIDDEN", {
						message: `${options.org.minRole} role required`,
					});
				}
			}
		}
		ctx.org = org;
		ctx.orgRole = orgRole;
		ctx.membership = member;
	} else {
		if (options.org && !options.org.optional) {
			throw new ORPCError("BAD_REQUEST", {
				message: "Organization ID is required",
			});
		}
		if (
			options.systemPermission &&
			!hasSystemPermission(systemAC, systemRole, options.systemPermission)
		) {
			throw new ORPCError("FORBIDDEN", { message: "Insufficient permissions" });
		}
	}

	if (options.plan || options.requireActiveSubscription || options.limit) {
		const entitlement = await getUserEntitlement(user.id, {
			activeOrganizationId: ctx.org?.id,
		});
		ctx.entitlement = entitlement;
		ctx.planId = entitlement.planId;
		ctx.planTier = entitlement.tier;

		if (options.plan && !meetsTier(entitlement.tier, options.plan)) {
			throw new ORPCError("FORBIDDEN", {
				message: "This feature requires a higher plan",
			});
		}

		if (
			options.requireActiveSubscription &&
			paymentsConfig.requireActiveSubscription &&
			entitlement.planId === "free"
		) {
			throw new ORPCError("FORBIDDEN", {
				message: "An active subscription is required",
			});
		}
	}

	if (options.limit) {
		const limitValue = entitledLimit(ctx, options.limit.key);
		const currentCount = await options.limit.count(ctx);
		const result = checkLimit(limitValue, currentCount);
		if (!result.ok) {
			if (result.reason === "feature-not-available") {
				throw new ORPCError("FORBIDDEN", {
					message: "This feature is not available on your plan",
				});
			}
			throw new ORPCError("FORBIDDEN", {
				message: `Limit exceeded (${result.current}/${result.limit})`,
			});
		}
	}

	return ctx;
}

export { PERMISSIONS };
