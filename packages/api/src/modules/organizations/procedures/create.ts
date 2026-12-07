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

// Better Auth's `organizationLimit` as a typed FORBIDDEN (`membership_limit`); a raw APIError would be a 500.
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

const SLUG_TAKEN_CODES = new Set([
	"ORGANIZATION_ALREADY_EXISTS",
	"ORGANIZATION_SLUG_ALREADY_TAKEN",
]);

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

// P2002: two creates with one slug both passed Better Auth's slug check.
function isSlugIndexViolation(err: unknown): boolean {
	if (!(err instanceof Error) || !("code" in err) || err.code !== "P2002") {
		return false;
	}
	const meta = "meta" in err ? JSON.stringify(err.meta) : "";
	return `${meta} ${err.message}`.includes("organization_slug_key");
}

// A taken slug as a typed CONFLICT (`slug_taken`) instead of a 500.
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
	// Owned orgs only, against the personal plan's limit; `organizations.quota` reads the same numbers.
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
