/**
 * Wires the auth security policies (`../hooks/`) into Better Auth and sets their order.
 * Order matters: guards in `hooks.before` refuse before Better Auth deletes or changes anything.
 * Docs: security
 */
import {
	getInvitationOrganizationId,
	getOrganizationBySlug,
	getOrganizationMemberRole,
	revokeApiKeysForUser,
	revokeOAuthTokensForUser,
} from "@fuutu/db";
import type { BetterAuthOptions } from "better-auth";
import {
	createAuthMiddleware,
	getAuthoritativeSessionFromCtx,
	getOAuthState,
	getSessionFromCtx,
} from "better-auth/api";
import type { OrganizationOptions } from "better-auth/plugins";
import { adminPlugin } from "../admin-plugin";
import { authConfig } from "../config";
import {
	assertUserDeletionRequest,
	beforeUserDelete,
	beforeUserRowDelete,
} from "../hooks/account-deletion";
import {
	logApiKeysRevoked,
	logPasswordReset,
	logSignOut,
	recordAuthRequest,
} from "../hooks/audit";
import { assertDeleteUserReauth } from "../hooks/delete-user-reauth";
import { notifyPreviousEmailAfterChange } from "../hooks/email-change-notice";
import { assertSessionForEmailVerification } from "../hooks/email-verification-session";
import { assertFreshSession } from "../hooks/fresh-session";
import { assertNotImpersonating } from "../hooks/impersonation-guard";
import {
	assertImpersonationActive,
	isEndedImpersonationResult,
} from "../hooks/impersonation-session";
import { assertInvitationForSignup } from "../hooks/invitation-only";
import {
	assertOwnerRemainsAfterRemoval,
	assertOwnerRemainsAfterRoleChange,
	restoreOwnerIfNoneLeft,
} from "../hooks/last-owner";
import {
	assertRegistrationWithinLimits,
	getAuthorizeParams,
	getPromptNoneBlockUrl,
	getUnverifiedErrorRedirect,
} from "../hooks/mcp-oauth-guards";
import {
	revokeOAuthTokensAfterAccountChange,
	revokeOAuthTokensBeforeConsentDelete,
} from "../hooks/mcp-oauth-revocation";
import {
	revokeApiKeysAfterLeave,
	revokeApiKeysOfRemovedMember,
} from "../hooks/member-api-keys";
import { assertRoleAssignmentAllowed } from "../hooks/org-role-assignment";
import {
	hideInvitationsFromNonInviters,
	hideOtherMembersFromNonManagers,
} from "../hooks/organization-invitations";
import { assertMemberReadAllowed } from "../hooks/organization-member-reads";
import { assertPasswordPolicy } from "../hooks/password-policy";
import { syncSeatsAfterLeave } from "../hooks/payments-sync";
import { assertProfileInput } from "../hooks/profile-input";
import {
	assertSecondFactorForNewAccountLink,
	assertSecondFactorForNewSession,
} from "../hooks/second-factor-session";
import { assertSignupPolicy } from "../hooks/signup-policy";
import {
	markMailboxProof,
	revokeUnprovenCredentials,
} from "../hooks/unproven-credentials";
import { assertVerifiedEmailForChange } from "../hooks/verified-email-change";
import { assertVerifiedEmailForCredential } from "../hooks/verified-email-credentials";
import { saasBaseUrl } from "../lib/saas-url";
import { mcpOAuth } from "../mcp-oauth";

export { authIpAddressOptions } from "../client-ip-header";
export {
	composeDisabledPaths,
	ORGANIZATION_INVITATION_READ_PATHS,
	ORGANIZATION_MUTATION_PATHS,
} from "./disabled-paths";

const getErrorPageUrl = (context: {
	baseURL: string;
	options: { onAPIError?: { errorURL?: string } };
}) => context.options.onAPIError?.errorURL || `${context.baseURL}/error`;

/** Better Auth `hooks`: the request guards and response filters. */
export const securityHooks = {
	before: createAuthMiddleware(async (ctx) => {
		// The session is gone once the endpoint ran, so record it first.
		if (ctx.path === "/sign-out") {
			const session = await getSessionFromCtx(ctx).catch(() => null);
			if (session) {
				await logSignOut({
					userId: session.user.id,
					impersonatedBy: (
						session.session as { impersonatedBy?: string | null }
					).impersonatedBy,
				});
			}
		}
		assertPasswordPolicy(ctx.path, ctx.body);
		await assertNotImpersonating({
			path: ctx.path,
			getSession: () => getSessionFromCtx(ctx),
		});
		await assertProfileInput({
			path: ctx.path,
			body: ctx.body,
			getSession: () => getSessionFromCtx(ctx),
		});
		await assertFreshSession({
			path: ctx.path,
			getSession: () => getSessionFromCtx(ctx),
		});
		await assertVerifiedEmailForChange({
			path: ctx.path,
			getSession: () => getSessionFromCtx(ctx),
		});
		await assertVerifiedEmailForCredential({
			path: ctx.path,
			getSession: () => getSessionFromCtx(ctx),
		});
		await assertSessionForEmailVerification({
			enabled: !authConfig.signup.requireEmailVerification,
			path: ctx.path,
			query: ctx.query,
			secret: ctx.context.secret,
			appBaseUrl: saasBaseUrl,
			getSession: () => getSessionFromCtx(ctx),
			redirect: (url) => ctx.redirect(url),
		});
		await assertDeleteUserReauth({
			path: ctx.path,
			body: ctx.body,
			getSession: () => getSessionFromCtx(ctx),
			hasPassword: async (userId) =>
				Boolean(
					(await ctx.context.internalAdapter.findCredentialAccount(userId))
						?.password,
				),
		});
		await assertImpersonationActive({
			path: ctx.path,
			getSession: () => getSessionFromCtx(ctx),
		});
		await assertMemberReadAllowed({
			path: ctx.path,
			query: ctx.query,
			getSession: () => getSessionFromCtx(ctx),
			orgIdBySlug: async (slug) =>
				(await getOrganizationBySlug(slug))?.id ?? null,
			roleOf: (organizationId, userId) =>
				getOrganizationMemberRole(organizationId, userId),
		});
		await assertRoleAssignmentAllowed({
			path: ctx.path,
			body: ctx.body,
			getSession: () => getSessionFromCtx(ctx),
			roleOf: (organizationId, userId) =>
				getOrganizationMemberRole(organizationId, userId),
			findMember: (memberId) =>
				ctx.context.adapter.findOne<{
					userId: string;
					role: string;
					organizationId: string;
				}>({ model: "member", where: [{ field: "id", value: memberId }] }),
			findMemberByEmail: async (organizationId, email) => {
				const found = await ctx.context.internalAdapter.findUserByEmail(email);
				if (!found) return null;
				return ctx.context.adapter.findOne<{
					userId: string;
					role: string;
					organizationId: string;
				}>({
					model: "member",
					where: [
						{ field: "organizationId", value: organizationId },
						{ field: "userId", value: found.user.id },
					],
				});
			},
			invitationOrgId: async (invitationId) =>
				(await getInvitationOrganizationId(invitationId))?.organizationId ??
				null,
		});
		// Before Better Auth deletes sessions or credentials.
		await assertUserDeletionRequest({
			path: ctx.path,
			body: ctx.body,
			// Bypasses the cookie cache so a demoted admin's cached role cannot pass.
			getSession: () => getAuthoritativeSessionFromCtx(ctx),
			// The admin plugin's own permission check, reading the role from the user row.
			canRemoveUsers: async (callerId) => {
				const result = await adminPlugin.endpoints.userHasPermission({
					body: {
						userId: callerId,
						permissions: { user: ["delete"] },
					},
					// A copy: the endpoint resets `context.session`.
					context: { ...ctx.context, session: null },
				});
				return result.success === true;
			},
		});
		if (!mcpOAuth.active) return;

		if (ctx.path === "/oauth2/register") {
			assertRegistrationWithinLimits(
				ctx.body,
				ctx.request?.headers.get("content-length"),
			);
		}
		if (ctx.path === "/oauth2/authorize") {
			const url = await getPromptNoneBlockUrl(
				getAuthorizeParams(ctx.query, ctx.body),
				getErrorPageUrl(ctx.context),
			);
			if (url) {
				const fromFetch =
					ctx.request?.headers.get("sec-fetch-mode") === "cors" ||
					ctx.headers?.get("accept")?.includes("application/json");
				if (fromFetch) return ctx.json({ redirect: true, url });
				throw ctx.redirect(url);
			}
		}
		if (ctx.path === "/oauth2/delete-consent") {
			const session = await getSessionFromCtx(ctx);
			await revokeOAuthTokensBeforeConsentDelete({
				path: ctx.path,
				body: ctx.body,
				userId: session?.user.id,
			});
		}
	}),
	after: createAuthMiddleware(async (ctx) => {
		// Audit first: the filters below may answer early.
		await recordAuthRequest({
			path: ctx.path,
			body: ctx.body,
			returned: ctx.context.returned,
			user: ctx.context.session?.user,
		});
		const withoutInvitations = hideInvitationsFromNonInviters({
			path: ctx.path,
			returned: ctx.context.returned,
			userId: ctx.context.session?.user.id,
		});
		const withoutOtherMembers = hideOtherMembersFromNonManagers({
			path: ctx.path,
			returned: withoutInvitations ?? ctx.context.returned,
			userId: ctx.context.session?.user.id,
		});
		const redacted = withoutOtherMembers ?? withoutInvitations;
		if (redacted) return ctx.json(redacted);
		await notifyPreviousEmailAfterChange({
			path: ctx.path,
			token: ctx.query?.token,
			returned: ctx.context.returned,
			secret: ctx.context.secret,
		});
		if (
			await isEndedImpersonationResult({
				path: ctx.path,
				returned: ctx.context.returned,
			})
		) {
			return ctx.json(null);
		}
		await revokeApiKeysAfterLeave({
			path: ctx.path,
			returned: ctx.context.returned,
			body: ctx.body,
			userId: ctx.context.session?.user.id,
		});
		await syncSeatsAfterLeave({
			path: ctx.path,
			returned: ctx.context.returned,
			body: ctx.body,
		});
		if (!mcpOAuth.active) return;
		if (ctx.path === "/oauth2/authorize") {
			const replacement = await getUnverifiedErrorRedirect({
				returned: ctx.context.returned,
				params: getAuthorizeParams(ctx.query, ctx.body),
				appOrigin: new URL(ctx.context.baseURL).origin,
				errorPageUrl: getErrorPageUrl(ctx.context),
			});
			if (replacement?.mode === "json") {
				return ctx.json({ redirect: true, url: replacement.url });
			}
			if (replacement) throw ctx.redirect(replacement.url);
			return;
		}
		await revokeOAuthTokensAfterAccountChange({
			path: ctx.path,
			returned: ctx.context.returned,
			userId: ctx.context.session?.user.id,
		});
	}),
} satisfies NonNullable<BetterAuthOptions["hooks"]>;

/** Security part of `databaseHooks`; `index.ts` runs it before the lifecycle side effects. */
export const securityDatabaseHooks = {
	user: {
		create: {
			before: async (user, ctx) => {
				assertSignupPolicy({ email: user.email }, ctx);
				await assertInvitationForSignup({ email: user.email }, ctx);
			},
		},
		delete: {
			before: async (user) => {
				// Backstop: sessions and credentials are already gone here; the request guards refuse first.
				await beforeUserRowDelete(user.id);
			},
		},
		// A mailbox proof of an unverified account removes the squatter's credentials.
		update: {
			before: async (data, ctx) =>
				markMailboxProof(data, ctx, {
					twoFactor: authConfig.features.twoFactor,
				}),
			after: async (user, ctx) => {
				const adapter = ctx?.context.adapter;
				const deleteRows = async (model: string, userId: string) => {
					await adapter?.deleteMany({
						model,
						where: [{ field: "userId", value: userId }],
					});
				};
				await revokeUnprovenCredentials(user, ctx, {
					deletePasskeys: async (id) => {
						if (authConfig.features.passkeys) await deleteRows("passkey", id);
					},
					deleteTwoFactor: async (id) => {
						if (authConfig.features.twoFactor) {
							await deleteRows("twoFactor", id);
						}
					},
					revokeApiKeys: async (id) => {
						await logApiKeysRevoked({
							userId: id,
							count: await revokeApiKeysForUser(id),
							reason: "mailbox_proof",
						});
					},
					revokeOAuthTokens: async (id) => {
						if (mcpOAuth.active) await revokeOAuthTokensForUser(id);
					},
				});
			},
		},
	},
	account: {
		create: {
			// A refused social sign-in must not leave the account linked to a 2FA user.
			before: async (account, ctx) => {
				if (!authConfig.features.twoFactor || !ctx) return;
				await assertSecondFactorForNewAccountLink({
					path: ctx.path,
					userId: account.userId,
					isLinkFlow: async () =>
						Boolean((await getOAuthState().catch(() => null))?.link),
					findUser: (id) => ctx.context.internalAdapter.findUserById(id),
					errorPageUrl: () => getErrorPageUrl(ctx.context),
					redirect: (url) => ctx.redirect(url),
				});
			},
		},
	},
	session: {
		create: {
			// Magic link and social sign-in never skip 2FA.
			before: async (session, ctx) => {
				if (!authConfig.features.twoFactor || !ctx) return;
				await assertSecondFactorForNewSession({
					path: ctx.path,
					userId: session.userId,
					findUser: (id) => ctx.context.internalAdapter.findUserById(id),
					errorPageUrl: () => getErrorPageUrl(ctx.context),
					redirect: (url) => ctx.redirect(url),
				});
			},
		},
	},
} satisfies NonNullable<BetterAuthOptions["databaseHooks"]>;

/** `user.deleteUser.beforeDelete`: refuses sole owners and cancels subscriptions before anything is deleted. */
export async function deleteUserBeforeDelete(user: {
	id: string;
}): Promise<void> {
	await beforeUserDelete(user.id);
}

/** Security part of `organizationHooks`; `index.ts` adds seat limits and payment syncs. */
export const securityOrganizationHooks = {
	beforeRemoveMember: async ({ member }) => {
		await assertOwnerRemainsAfterRemoval({ member });
		await revokeApiKeysOfRemovedMember(member);
	},
	// The organization always keeps an owner.
	beforeUpdateMemberRole: async ({ member, newRole }) => {
		await assertOwnerRemainsAfterRoleChange({ member, newRole });
	},
	afterUpdateMemberRole: async ({ member, previousRole }) => {
		await restoreOwnerIfNoneLeft({ member, previousRole });
	},
} satisfies NonNullable<OrganizationOptions["organizationHooks"]>;

/** MCP refresh tokens and API keys outlive sessions, so a reset must cut them off too. */
export async function revokeCredentialsOnPasswordReset({
	user,
}: {
	user: { id: string };
}): Promise<void> {
	await logPasswordReset(user.id);
	if (mcpOAuth.active) await revokeOAuthTokensForUser(user.id);
	await logApiKeysRevoked({
		userId: user.id,
		count: await revokeApiKeysForUser(user.id),
		reason: "password_reset",
	});
}
