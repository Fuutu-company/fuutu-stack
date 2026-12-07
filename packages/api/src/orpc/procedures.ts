import { isBanActive, type UserWithRole } from "@fuutu/auth/types";
import { getUserAccessState, isUserSessionLive } from "@fuutu/db";
import {
	hasSystemPermission,
	type KnownPermission,
	PERMISSIONS,
	SYSTEM_POLICY,
	SystemAccessControl,
	toSystemRole,
} from "@fuutu/rbac";

export { PERMISSIONS } from "@fuutu/rbac";

import { type EvlogOrpcContext, evlog } from "@fuutu/logs/orpc";
import { ORPCError, os } from "@orpc/server";
import type { Context } from "../context";
import { auditCapture } from "./middleware/audit";
import {
	type AuthorizeOptions,
	assertNotImpersonating,
	assertSessionCaller,
	runAuthorize,
} from "./middleware/authorize";
import { markPolicy } from "./policy-markers";

const systemAC = new SystemAccessControl(SYSTEM_POLICY);

// `log` stays Partial<>: without withEvlog() (e.g. `call()` in tests) evlog() is a no-op.
export const publicProcedure = os
	.$context<Context & Partial<EvlogOrpcContext>>()
	.use(evlog<Context & Partial<EvlogOrpcContext>>())
	.use(auditCapture)
	.use(({ context, next }) => {
		// ORPCError carries no headers, so the delay goes in the message instead of Retry-After.
		if (context.preAuthRateLimited) {
			throw new ORPCError("TOO_MANY_REQUESTS", {
				status: 429,
				message: `Rate limit exceeded. Try again in ${context.preAuthRateLimited.retryAfter} seconds.`,
			});
		}
		// A plan-gated key gets a typed 402 instead of silently degrading to anonymous.
		if (context.apiKeyUpgradeRequired) {
			throw new ORPCError("PAYMENT_REQUIRED", {
				status: 402,
				message: "Upgrade required",
				data: context.apiKeyUpgradeRequired,
			});
		}
		return next();
	});

export const protectedProcedure = publicProcedure.use(
	async ({ context, next }, input) => {
		if (!context.session?.user) {
			throw new ORPCError("UNAUTHORIZED");
		}
		const user = context.session.user as UserWithRole;
		// Mirrors runAuthorize: a still-valid session must not outlive a ban.
		if (isBanActive(user)) {
			throw new ORPCError("FORBIDDEN", { message: "Account is banned" });
		}
		// Org-scoped API keys reach only inputs naming their own org; the handler then checks permission.
		const pinnedOrg = context.apiKey?.organizationId;
		if (pinnedOrg) {
			const inputOrg = (input as { organizationId?: string } | undefined)
				?.organizationId;
			if (inputOrg !== pinnedOrg) {
				throw new ORPCError("FORBIDDEN", {
					message:
						"Organization-scoped API keys can only access their own organization",
				});
			}
		}

		return next({
			context: { user },
		});
	},
);

/** `systemAdminProcedure(PERMISSIONS.VIEW_ADMIN)`. */
export const adminProcedure = systemAdminProcedure(PERMISSIONS.VIEW_ADMIN);

/** Rejects impersonation sessions on `protectedProcedure` (`authProcedure`: `denyImpersonation: true`). */
export const denyImpersonation = markPolicy(
	os.$context<Pick<Context, "session">>().middleware(({ context, next }) => {
		assertNotImpersonating(context);
		return next();
	}),
	{ denyImpersonation: true },
);

/** Rejects API-key callers on `protectedProcedure` (`authProcedure`: `sessionOnly: true`). */
export const sessionOnly = markPolicy(
	os.$context<Pick<Context, "apiKey">>().middleware(({ context, next }) => {
		assertSessionCaller(context);
		return next();
	}),
	{ sessionOnly: true },
);

/** Admits an API-key caller only if its key lists `scope` explicitly (unscoped keys too are refused). */
export function requireApiKeyScope(scope: string) {
	return os
		.$context<Pick<Context, "apiKey">>()
		.middleware(({ context, next }) => {
			if (context.apiKey && !(context.apiKey.scopes ?? []).includes(scope)) {
				throw new ORPCError("FORBIDDEN", {
					message: `This API key needs the "${scope}" scope`,
				});
			}
			return next();
		});
}

/** Requires a SYSTEM permission (system role, not org role; org checks: `authProcedure`). */
export function permissionProcedure(permission: KnownPermission) {
	return protectedProcedure.use(async ({ context, next }) => {
		const role = toSystemRole(context.user.role);
		if (!hasSystemPermission(systemAC, role, permission)) {
			throw new ORPCError("FORBIDDEN", {
				message: "Insufficient permissions",
			});
		}
		return next({ context: { user: context.user, role } });
	});
}

/**
 * Back-office procedure for `admin.*`: session only, no impersonation, and role, ban and session
 * re-read from the DB so a demotion applies before the cookie cache expires.
 * Not `authProcedure`: an `organizationId` in the input must never switch to org scope.
 */
export function systemAdminProcedure(permission: KnownPermission) {
	return permissionProcedure(permission).use(
		markPolicy(systemAdminMiddleware(permission), {
			denyImpersonation: true,
			sessionOnly: true,
			systemAdmin: true,
			// Admin mutations write their own `admin.*` row (modules/admin/audit.ts).
			audit: "admin.*",
		}),
	);
}

function systemAdminMiddleware(permission: KnownPermission) {
	return os
		.$context<Context & { user: UserWithRole }>()
		.middleware(async ({ context, next }) => {
			if (context.apiKey || !context.session?.session) {
				throw new ORPCError("FORBIDDEN", {
					message: "Admin actions require a signed-in session",
				});
			}
			assertNotImpersonating(context);
			const [state, live] = await Promise.all([
				getUserAccessState(context.user.id),
				isUserSessionLive({
					userId: context.user.id,
					sessionId: context.session.session.id,
				}),
			]);
			if (!state || !live) {
				throw new ORPCError("UNAUTHORIZED");
			}
			if (isBanActive(state)) {
				throw new ORPCError("FORBIDDEN", { message: "Account is banned" });
			}
			const role = toSystemRole(state.role);
			if (!hasSystemPermission(systemAC, role, permission)) {
				throw new ORPCError("FORBIDDEN", {
					message: "Insufficient permissions",
				});
			}
			return next({
				context: { user: { ...context.user, role: state.role }, role },
			});
		});
}

/**
 * The preferred protected-procedure builder: auth, permissions, plan, subscription and limits in one config.
 * Dual-scoped resources set both `systemPermission` and `org: { …, optional: true }`.
 * Docs: api/protect-procedures
 */
export function authProcedure(options: AuthorizeOptions = {}) {
	const authorize = os
		.$context<Context & Partial<EvlogOrpcContext>>()
		.middleware(async ({ context, next }, input) => {
			const authCtx = await runAuthorize(options, context, input);
			return next({ context: authCtx });
		});
	return publicProcedure.use(
		markPolicy(authorize, {
			...(options.denyImpersonation && { denyImpersonation: true }),
			...(options.sessionOnly && { sessionOnly: true }),
		}),
	);
}
