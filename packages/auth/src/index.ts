import { mcp } from "@better-auth/mcp";
import { DEFAULT_OAUTH_SCOPES } from "@better-auth/oauth-provider";
import { passkey } from "@better-auth/passkey";
import { config } from "@fuutu/config";
import { getUserByEmail } from "@fuutu/db";
import { db } from "@fuutu/db/internal/client";
import { env } from "@fuutu/env/saas";
import { createLogger } from "@fuutu/logs";
import { createCustomerForUser } from "@fuutu/payments";
import { signedInHintCookieName } from "@fuutu/utils/signed-in-hint";
import type { BetterAuthOptions, Auth as ServerAuth } from "better-auth";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import {
	jwt,
	lastLoginMethod,
	magicLink,
	multiSession,
	openAPI,
	organization,
	twoFactor,
	username,
} from "better-auth/plugins";
import { adminPlugin } from "./admin-plugin";
import { authConfig } from "./config";
import { beforeOrganizationDelete } from "./hooks/account-deletion";
import {
	persistActiveOrganizationChange,
	restoreActiveOrganization,
} from "./hooks/active-organization";
import {
	eraseAccountFromAuditLog,
	logAccountDeleted,
	logSessionCreated,
	logSignUp,
	organizationAuditHooks,
} from "./hooks/audit";
import { syncSeatsForOrganization } from "./hooks/payments-sync";
import {
	assertInviteSeatAvailable,
	assertSeatAvailable,
} from "./hooks/seat-limit";
import { emitUserCreatedOnFirstMembership } from "./hooks/user-created";
import { sendEmail } from "./lib/email";
import { sendOrganizationInvitationEmail } from "./lib/invitation-email";
import { saasBaseUrl } from "./lib/saas-url";
import { MCP_ORG_CLAIM, mcpOAuth } from "./mcp-oauth";
import { getSocialCredentials, isSocialProviderActive } from "./methods";
import { betterAuthOrgAccess } from "./org-access-control";
import { mcpConnectedApps } from "./plugins/mcp-connected-apps";
import {
	resolveSignedInHintDomain,
	signedInHint,
	signedInHintWarnings,
} from "./plugins/signed-in-hint";
import { readOnlyRateLimitRules } from "./rate-limit-rules";
import {
	authIpAddressOptions,
	composeDisabledPaths,
	deleteUserBeforeDelete,
	revokeCredentialsOnPasswordReset,
	securityDatabaseHooks,
	securityHooks,
	securityOrganizationHooks,
} from "./security";

const log = createLogger({ scope: "auth" });

for (const warning of signedInHintWarnings({
	enabled: authConfig.signedInHint.enabled,
	authCookiePrefix: env.FUUTU_AUTH_COOKIE_PREFIX,
	publicCookiePrefix: env.NEXT_PUBLIC_AUTH_COOKIE_PREFIX,
})) {
	log.warn(warning);
}

if (env.FUUTU_DISABLE_RATE_LIMIT) {
	log.warn(
		"FUUTU_DISABLE_RATE_LIMIT is set — auth rate limiting is DISABLED. Intended for CI/E2E only; never set this in production.",
	);
}

if (
	env.NODE_ENV === "production" &&
	!env.TRUST_PROXY_HEADERS &&
	authConfig.rateLimiting.enabled &&
	!env.FUUTU_DISABLE_RATE_LIMIT
) {
	log.warn(
		"TRUST_PROXY_HEADERS is off: client IPs are untrusted, so every client shares one auth rate-limit bucket per endpoint (sign-in, sign-up, password reset). Set TRUST_PROXY_HEADERS=1 behind a reverse proxy that writes X-Forwarded-For.",
	);
}

if (!env.NEXT_PUBLIC_SAAS_URL && env.NODE_ENV === "production") {
	log.warn(
		"NEXT_PUBLIC_SAAS_URL is unset — auth emails and passkeys will point at http://localhost:3000.",
	);
}

const socialCredentials = getSocialCredentials();

/** MCP OAuth access tokens are JWTs and cannot be revoked. */
const MCP_ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

/** Closed via `disabledPaths`. */
const adminEndpointPaths = Object.values(adminPlugin.endpoints).map(
	(endpoint) => endpoint.path,
);

const authOptions = {
	database: prismaAdapter(db, {
		provider: "postgresql",
	}),
	baseURL: env.BETTER_AUTH_URL,
	secret: env.BETTER_AUTH_SECRET,
	trustedOrigins:
		env.CORS_CREDENTIALS && env.CORS_ORIGIN ? [env.CORS_ORIGIN] : [],

	// Otherwise production redirects auth errors to `/?error=…`, where the error vanishes.
	onAPIError: {
		errorURL: `${saasBaseUrl}${authConfig.redirects.error}`,
	},

	disabledPaths: composeDisabledPaths({
		mcpOAuthActive: mcpOAuth.active,
		adminEndpointPaths,
		exposeAdminEndpoints: authConfig.admin.exposeAuthEndpoints,
		exposeOrganizationEndpoints: authConfig.organizations.exposeAuthEndpoints,
	}),

	// Stored in Postgres so limits hold across instances. Off with FUUTU_DISABLE_RATE_LIMIT (CI E2E).
	rateLimit: {
		enabled: authConfig.rateLimiting.enabled && !env.FUUTU_DISABLE_RATE_LIMIT,
		window: authConfig.rateLimiting.window,
		max: authConfig.rateLimiting.max,
		customRules: readOnlyRateLimitRules(),
		storage: "database",
	},

	session: {
		expiresIn: authConfig.session.expiresIn,
		updateAge: authConfig.session.updateAge,
		cookieCache: {
			enabled: authConfig.session.cookieCache.enabled,
			maxAge: authConfig.session.cookieCache.maxAge,
		},
	},

	user: {
		additionalFields: {
			locale: {
				type: "string",
				required: false,
			},
			onboardingComplete: {
				type: "boolean",
				required: false,
				defaultValue: false,
				input: false,
			},
			paymentsCustomerId: {
				type: "string",
				required: false,
				input: false,
			},
			lastActiveOrganizationId: {
				type: "string",
				required: false,
				input: false,
			},
		},
		deleteUser: {
			enabled: authConfig.features.deleteAccount,
			beforeDelete: deleteUserBeforeDelete,
		},
		changeEmail: {
			enabled: authConfig.features.changeEmail,
			// Confirmation goes to the CURRENT address so a session thief cannot move
			// the account to their own mailbox.
			sendChangeEmailConfirmation: async ({
				user,
				newEmail,
				url,
			}: {
				user: { email: string; name: string; locale?: string };
				newEmail: string;
				url: string;
			}) => {
				try {
					await sendEmail({
						to: user.email,
						template: "email-change-verification",
						data: {
							name: user.name,
							verificationUrl: url,
							newEmail,
							locale: user.locale,
						},
					});
				} catch (err) {
					log.error("change email confirmation failed", { err: String(err) });
				}
			},
		},
	},

	hooks: securityHooks,

	emailAndPassword: {
		enabled: authConfig.features.emailPassword,
		disableSignUp: !authConfig.signup.enabled,
		autoSignIn: !authConfig.signup.requireEmailVerification,
		requireEmailVerification: authConfig.signup.requireEmailVerification,
		minPasswordLength: authConfig.passwordPolicy.minLength,
		maxPasswordLength: authConfig.passwordPolicy.maxLength,
		// A reset is account recovery: every session (possibly the attacker's) ends.
		revokeSessionsOnPasswordReset: true,
		// OAuth tokens and API keys end too.
		onPasswordReset: revokeCredentialsOnPasswordReset,
		sendResetPassword: async ({
			user,
			url,
		}: {
			user: { email: string; name: string; locale?: string };
			url: string;
		}) => {
			try {
				await sendEmail({
					to: user.email,
					template: "password-reset",
					data: {
						name: user.name,
						resetUrl: url,
						locale: user.locale,
					},
				});
			} catch (err) {
				log.error("reset password email failed", { err: String(err) });
			}
		},
	},

	emailVerification: {
		// Invitations need a verified email; with `requireEmailVerification` users would otherwise be locked out.
		sendOnSignUp: true,
		sendVerificationEmail: async ({ user, url }) => {
			try {
				await sendEmail({
					to: user.email,
					template: "email-verification",
					data: {
						name: user.name,
						verificationUrl: url,
						locale: (user as { locale?: string }).locale,
					},
				});
			} catch (err) {
				log.error("verification email failed", { err: String(err) });
			}
		},
	},

	// Only providers with credentials; same predicate as the sign-in UI (`getAuthMethods`).
	socialProviders: {
		...(isSocialProviderActive("google", socialCredentials.google)
			? {
					google: {
						clientId: socialCredentials.google.clientId,
						clientSecret: socialCredentials.google.clientSecret,
						scope: [...authConfig.socialProviders.google.scopes],
					},
				}
			: {}),
		...(isSocialProviderActive("github", socialCredentials.github)
			? {
					github: {
						clientId: socialCredentials.github.clientId,
						clientSecret: socialCredentials.github.clientSecret,
						scope: [...authConfig.socialProviders.github.scopes],
					},
				}
			: {}),
	},

	account: {
		accountLinking: {
			enabled: authConfig.accountLinking.enabled,
			trustedProviders: [...authConfig.accountLinking.trustedProviders],
		},
	},

	advanced: {
		// Per-project cookie name in local dev (port slots); unset in production.
		...(env.FUUTU_AUTH_COOKIE_PREFIX
			? { cookiePrefix: env.FUUTU_AUTH_COOKIE_PREFIX }
			: {}),
		// Read only from the kit's own header (set from `getClientIp()`), never a
		// client-sent X-Forwarded-For.
		ipAddress: authIpAddressOptions,
		defaultCookieAttributes: {
			sameSite: authConfig.cookies.sameSite,
			// `secure` is intentionally not overridden: Better Auth derives it from BETTER_AUTH_URL.
			// Forcing it broke WebKit E2E on http://localhost (Linux WebKit drops Secure cookies there).
			httpOnly: authConfig.cookies.httpOnly,
		},
	},

	// Banned-user check lives in `requireAuth()` because Better Auth redirects are framework-specific.
	databaseHooks: {
		user: {
			create: {
				// Sign-up gates first.
				before: securityDatabaseHooks.user.create.before,
				after: async (user) => {
					await logSignUp({ id: user.id });
					// Best-effort: a provider failure must never abort sign-up.
					try {
						await createCustomerForUser({
							id: user.id,
							email: user.email,
							name: user.name,
						});
					} catch (err) {
						log.warn("create customer on signup failed", { err: String(err) });
					}
					// Best-effort: a delivery failure must never abort sign-up.
					try {
						await sendEmail({
							to: user.email,
							template: "new-user",
							data: {
								name: user.name,
								appUrl: saasBaseUrl,
								locale: (user as { locale?: string }).locale,
							},
						});
					} catch (err) {
						log.error("welcome email failed", { err: String(err) });
					}
				},
			},
			delete: {
				...securityDatabaseHooks.user.delete,
				after: async (user) => {
					await eraseAccountFromAuditLog(user);
					await logAccountDeleted(user.id);
				},
			},
			update: securityDatabaseHooks.user.update,
		},
		account: securityDatabaseHooks.account,
		session: {
			create: {
				// Restore the org the user last worked in, if still a member.
				before: async (session, ctx) => {
					// 2FA first.
					await securityDatabaseHooks.session.create.before(session, ctx);
					if (config.features.organizationsMode === "off") return;
					const activeOrganizationId = await restoreActiveOrganization(session);
					if (activeOrganizationId) {
						return { data: { ...session, activeOrganizationId } };
					}
				},
				after: async (session) => {
					// Audit must never break sign-in.
					try {
						await logSessionCreated({
							userId: session.userId,
							activeOrganizationId:
								typeof session.activeOrganizationId === "string"
									? session.activeOrganizationId
									: null,
							ipAddress: session.ipAddress,
							userAgent: session.userAgent,
							impersonatedBy:
								typeof session.impersonatedBy === "string"
									? session.impersonatedBy
									: null,
						});
					} catch (err) {
						log.warn("session audit log failed", { err: String(err) });
					}
				},
			},
			// Mirror org switches so the next sign-in restores the active org.
			update: {
				before: async (update, ctx) => {
					await persistActiveOrganizationChange(
						update,
						ctx?.context.session?.user.id,
					);
				},
			},
		},
	},

	plugins: [
		...(authConfig.features.twoFactor
			? [
					twoFactor({
						issuer: config.app.name,
					}),
				]
			: []),

		...(authConfig.features.username ? [username()] : []),

		// OpenAPI reference at `/api/auth/reference`; not exposed in production.
		...(env.NODE_ENV !== "production" ? [openAPI()] : []),

		...(authConfig.features.passkeys
			? [
					passkey({
						rpName: config.app.name,
						rpID: new URL(saasBaseUrl).hostname,
					}),
				]
			: []),

		...(config.features.organizationsMode !== "off"
			? [
					organization({
						// App org roles: Better Auth must know them to assign them and check its own endpoints.
						...betterAuthOrgAccess(),
						allowUserToCreateOrganization:
							authConfig.organizations.allowUserToCreateOrganization === "admin"
								? (user) => (user as { role?: string }).role === "admin"
								: authConfig.organizations.allowUserToCreateOrganization ===
									"all",
						organizationLimit: authConfig.organizations.organizationLimit,
						invitationExpiresIn: authConfig.organizations.invitationExpiresIn,
						// Anyone can sign up with an invited address, so invitations need a verified session email.
						requireEmailVerificationOnInvitation: true,
						async sendInvitationEmail({ email, id, organization, inviter }) {
							await sendOrganizationInvitationEmail({
								email,
								invitationId: id,
								organizationName: organization.name,
								inviterName: inviter.user.name,
								locale: (inviter.user as { locale?: string }).locale,
							});
						},
						// Seat sync with the payment provider; before* hooks enforce the seat cap.
						organizationHooks: {
							beforeAddMember: async ({ member }) => {
								await assertSeatAvailable(member.organizationId);
							},
							beforeCreateInvitation: async ({ invitation }) => {
								await assertInviteSeatAvailable(invitation.organizationId);
							},
							beforeAcceptInvitation: async ({ invitation }) => {
								await assertSeatAvailable(invitation.organizationId);
							},
							// Audit rows first; hooks below that share a name call them.
							...organizationAuditHooks,
							afterAddMember: async (data) => {
								const { member } = data;
								await organizationAuditHooks.afterAddMember(data);
								await syncSeatsForOrganization(member.organizationId);
								await emitUserCreatedOnFirstMembership(
									member.userId,
									member.organizationId,
								);
							},
							afterAcceptInvitation: async (data) => {
								const { invitation, member } = data;
								await organizationAuditHooks.afterAcceptInvitation(data);
								await syncSeatsForOrganization(invitation.organizationId);
								await emitUserCreatedOnFirstMembership(
									member.userId,
									invitation.organizationId,
								);
							},
							...securityOrganizationHooks,
							afterUpdateMemberRole: async (data) => {
								await organizationAuditHooks.afterUpdateMemberRole(data);
								await securityOrganizationHooks.afterUpdateMemberRole(data);
							},
							afterRemoveMember: async (data) => {
								await organizationAuditHooks.afterRemoveMember(data);
								await syncSeatsForOrganization(data.member.organizationId);
							},
							beforeDeleteOrganization: async ({ organization }) => {
								// A subscription that cannot be cancelled aborts the delete.
								await beforeOrganizationDelete(organization.id);
							},
						},
					}),
				]
			: []),

		adminPlugin,

		...(authConfig.features.multiSession ? [multiSession()] : []),

		// Highlights the last sign-in method to prevent accidental duplicate accounts.
		lastLoginMethod(),

		// Cookie read by the marketing site (`authConfig.signedInHint`).
		...(authConfig.signedInHint.enabled
			? [
					signedInHint({
						cookieName: signedInHintCookieName(env.FUUTU_AUTH_COOKIE_PREFIX),
						domain: resolveSignedInHintDomain(
							authConfig.signedInHint.cookieDomain,
							saasBaseUrl,
							env.NEXT_PUBLIC_MARKETING_URL,
						),
					}),
				]
			: []),

		// OAuth 2.1 authorization server for MCP clients (`/api/mcp`). Docs: ai/mcp-server
		...(mcpOAuth.active
			? [
					jwt({
						disableSettingJwtHeader: true,
						jwt: { issuer: mcpOAuth.issuer },
					}),
					mcp({
						loginPage: "/auth/sign-in",
						consentPage: "/auth/consent",
						resource: mcpOAuth.resource,
						// Explicit `allowedScopes`: the default seed writes `null`, which Prisma rejects for list columns.
						resources: [
							{
								identifier: mcpOAuth.resource,
								name: `${config.app.name} MCP`,
								allowedScopes: [...DEFAULT_OAUTH_SCOPES],
							},
						],
						// Open RFC 7591 registration for public clients (Claude Code, Cursor, VS Code).
						allowDynamicClientRegistration: true,
						allowUnauthenticatedClientRegistration: true,
						clientRegistrationDefaultApplicationType: "infer",
						// Consent per active organization; the org id rides into the token as `referenceId`.
						postLogin: {
							page: "/auth/consent",
							shouldRedirect: () => false,
							consentReferenceId: ({ session }) =>
								typeof session.activeOrganizationId === "string"
									? session.activeOrganizationId
									: undefined,
						},
						customAccessTokenClaims: ({ referenceId }) =>
							referenceId ? { [MCP_ORG_CLAIM]: referenceId } : {},
						// Access tokens are stateless JWTs that revocation cannot stop, so keep them short-lived.
						accessTokenExpiresIn: MCP_ACCESS_TOKEN_TTL_SECONDS,
					}),
					mcpConnectedApps(),
				]
			: []),

		...(authConfig.features.magicLink
			? [
					magicLink({
						disableSignUp: !authConfig.signup.enabled,
						sendMagicLink: async ({ email, url }) => {
							try {
								const recipient = await getUserByEmail(email);
								await sendEmail({
									to: email,
									template: "magic-link",
									data: {
										magicLinkUrl: url,
										locale: (recipient as { locale?: string } | null)?.locale,
									},
								});
							} catch (err) {
								log.error("magic link email failed", { err: String(err) });
							}
						},
					}),
				]
			: []),
	],
} satisfies BetterAuthOptions;

export const auth: ServerAuth<typeof authOptions> = betterAuth(authOptions);

export type Auth = typeof auth;
