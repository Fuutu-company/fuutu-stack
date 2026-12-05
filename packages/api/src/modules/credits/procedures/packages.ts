import {
	getCreditPackagesForOrganization,
	getCreditPackagesForUser,
} from "@fuutu/db";
import { PERMISSIONS } from "@fuutu/rbac";

import { z } from "zod";
import { requireOrgPermissionAccess } from "../../../orpc/org-access";
import { permissionProcedure } from "../../../orpc/procedures";

type CreditPackageRow = Awaited<
	ReturnType<typeof getCreditPackagesForUser>
>[number];

/** What a customer sees of a top-up package — never owner or purchase ids. */
const toPackageView = (pkg: CreditPackageRow) => ({
	id: pkg.id,
	meterKey: pkg.meterKey,
	amount: pkg.amount,
	consumed: pkg.consumed,
	expiresAt: pkg.expiresAt,
	category: pkg.category,
	customerNote: pkg.customerNote,
	revokedAt: pkg.revokedAt,
	createdAt: pkg.createdAt,
});

const packagesSchema = z.object({
	organizationId: z.string().min(1).optional(),
});

export const getPackages = permissionProcedure(PERMISSIONS.CREDIT.VIEW)
	.route({
		method: "GET",
		path: "/credits/packages",
		tags: ["Credits"],
		summary: "Get credit top-up packages",
		description:
			"Returns all top-up packages (active and expired) for the current user or organization.",
	})
	.input(packagesSchema)
	.handler(async ({ input, context }) => {
		if (input.organizationId) {
			await requireOrgPermissionAccess(
				input.organizationId,
				context.user.id,
				PERMISSIONS.CREDIT.VIEW,
				context,
			);
		}
		const packages = input.organizationId
			? await getCreditPackagesForOrganization(input.organizationId)
			: await getCreditPackagesForUser(context.user.id);
		return { packages: packages.map(toPackageView) };
	});
