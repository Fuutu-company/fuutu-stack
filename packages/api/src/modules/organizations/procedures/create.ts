import { auth } from "@fuutu/auth";
import { countOwnedOrganizationsForUser } from "@fuutu/db";
import { createLogger } from "@fuutu/logs";
import { PERMISSIONS } from "@fuutu/rbac";
import { dispatchEvent } from "@fuutu/webhooks";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { audited } from "../../../orpc/middleware/audit";
import { createRateLimitMiddleware } from "../../../orpc/middleware/rate-limit";
import { authProcedure } from "../../../orpc/procedures";
import { slugSchema } from "../shared";

const log = createLogger({ scope: "api:organizations" });

const createOrgSchema = z.object({
	name: z.string().min(1).max(100),
	slug: slugSchema,
});

/**
 * Better Auth's per-user cap (`authConfig.organizations.organizationLimit`,
 * off by default; counts joined orgs too) as a typed FORBIDDEN — a raw
 * APIError would flatten to a 500. `data.reason: "membership_limit"` tells
 * it apart from the plan's owned-org limit (`LIMITS[plan].organizations`).
 */
function toOrganizationLimitError(
	err: unknown,
): ORPCError<"FORBIDDEN", unknown> | null {
	if (
		!(err instanceof Error) ||
		err.name !== "APIError" ||
		!("body" in err) ||
		typeof err.body !== "object" ||
		err.body === null ||
		!("code" in err.body) ||
		err.body.code !== "YOU_HAVE_REACHED_THE_MAXIMUM_NUMBER_OF_ORGANIZATIONS"
	) {
		return null;
	}
	return new ORPCError("FORBIDDEN", {
		status: 403,
		message: "Organization limit reached",
		data: { reason: "membership_limit" },
	});
}

/** Better Auth codes for a slug that already belongs to an organization. */
const SLUG_TAKEN_CODES = new Set([
	"ORGANIZATION_ALREADY_EXISTS",
	"ORGANIZATION_SLUG_ALREADY_TAKEN",
]);

/** Better Auth's refusal of a slug that already belongs to an organization. */
function isSlugTakenApiError(err: unknown): boolean {
	return (
		err instanceof Error &&
		err.name === "APIError" &&
		"body" in err &&
		typeof err.body === "object" &&
		err.body !== null &&
		"code" in err.body &&
		typeof err.body.code === "string" &&
		SLUG_TAKEN_CODES.has(err.body.code)
	);
}

/**
 * The slug's unique index refused the insert (Prisma P2002): two creates
 * with one slug both passed Better Auth's slug check, this one lost.
 */
function isSlugIndexViolation(err: unknown): boolean {
	if (!(err instanceof Error) || !("code" in err) || err.code !== "P2002") {
		return false;
	}
	const meta = "meta" in err ? JSON.stringify(err.meta) : "";
	return `${meta} ${err.message}`.includes("organization_slug_key");
}

/**
 * A taken slug (a race past the UI's `checkSlug`, or an API client) as a
 * typed CONFLICT with `data.reason: "slug_taken"` — the create form shows
 * it on the slug field. Better Auth's APIError or Prisma's unique
 * violation would flatten to a 500.
 */
function toSlugTakenError(err: unknown): ORPCError<"CONFLICT", unknown> | null {
	if (!isSlugTakenApiError(err) && !isSlugIndexViolation(err)) return null;
	return new ORPCError("CONFLICT", {
		status: 409,
		message: "Organization slug is taken",
		data: { reason: "slug_taken" },
	});
}

export const createOrganization = authProcedure({
	systemPermission: PERMISSIONS.ORGANIZATION.CREATE,
	sessionOnly: true,
	// Per-user abuse cap: orgs the user OWNS (joined orgs never count)
	// against the personal plan's LIMITS.organizations — no org context, so
	// the user entitlement applies. Each new org has its own billing and
	// starts on free. `organizations.quota` reads the same numbers.
	limit: {
		key: "organizations",
		count: async (ctx) => countOwnedOrganizationsForUser(ctx.user.id),
	},
})
	.use(createRateLimitMiddleware({ endpoint: "organizationMutation" }))
	.route({
		method: "POST",
		path: "/organizations",
		tags: ["Organizations"],
		summary: "Create organization",
		description: "Creates a new organization with the current user as owner.",
	})
	.input(createOrgSchema)
	.use(audited.delegated("org.created", "organizationHooks (@fuutu/auth)"))
	.handler(async ({ input, context }) => {
		let org: Awaited<ReturnType<typeof auth.api.createOrganization>>;
		try {
			org = await auth.api.createOrganization({
				body: { name: input.name, slug: input.slug },
				headers: context.headers,
			});
		} catch (err) {
			throw toOrganizationLimitError(err) ?? toSlugTakenError(err) ?? err;
		}
		if (org?.id) {
			try {
				await dispatchEvent({
					event: "organization.created",
					organizationId: org.id,
					userId: context.user.id,
					payload: {
						organizationId: org.id,
						name: org.name,
						slug: org.slug,
					},
				});
			} catch (err) {
				log.warn("webhook dispatch failed", { err });
			}
		}
		return org;
	});
