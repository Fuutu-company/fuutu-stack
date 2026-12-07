"use client";

import { authClient } from "@fuutu/auth/client";
import { createLogger } from "@fuutu/logs";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import {
	isSlugTakenError,
	organizationLimitKey,
	planGateMessage,
} from "@/lib/api-error";
import { orpc } from "@/utils/orpc";
import { canCreateOrganization } from "./can-create-organization";
import { syncOrganizationState } from "./sync-organization-state";
import { uploadOrganizationLogo } from "./upload-organization-logo";

const log = createLogger({ scope: "create-organization" });

export type CreateOrganizationInput = {
	name: string;
	slug: string;
	/** Uploaded after the org exists (the presign needs its id). */
	logo?: File | null;
};

export type CreatedOrganization = {
	id: string;
	slug: string;
	logoFailed: boolean;
};

/**
 * The one way the UI creates an org: slug check, create (Better Auth makes it
 * active), optional logo (a failure never undoes the create), client sync,
 * then navigate. Build your own create UI on it. Docs: organizations/create
 */
export function useCreateOrganization() {
	const t = useTranslations();
	const router = useRouter();
	const { data: session } = authClient.useSession();
	const allowed = canCreateOrganization(
		session?.user as { role?: string | null } | undefined,
	);
	const quotaQuery = useQuery(
		orpc.organizations.quota.queryOptions({ input: {}, enabled: allowed }),
	);
	const [isPending, setIsPending] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [slugError, setSlugError] = useState<string | null>(null);

	async function create(
		input: CreateOrganizationInput,
		options: { navigate?: boolean } = {},
	): Promise<CreatedOrganization | null> {
		const navigate = options.navigate ?? true;
		setError(null);
		setSlugError(null);
		setIsPending(true);
		try {
			const slugRes = await authClient.organization.checkSlug({
				slug: input.slug,
			});
			if (slugRes.error || slugRes.data?.status === false) {
				setSlugError(t("organizations.list.slugTaken"));
				return null;
			}
			const org = await orpc.organizations.create.call({
				name: input.name,
				slug: input.slug,
			});
			const slug = org?.slug ?? input.slug;
			let logoFailed = false;
			if (input.logo && org?.id) {
				try {
					await uploadOrganizationLogo(org.id, input.logo);
				} catch (err) {
					log.warn("logo upload after create failed", { err });
					logoFailed = true;
					toast.error(t("organizations.create.logoFailed"));
				}
			}
			await Promise.all([syncOrganizationState(), quotaQuery.refetch()]);
			if (navigate) {
				router.push(`/organizations/${encodeURIComponent(slug)}/dashboard`);
			}
			return { id: org?.id ?? "", slug, logoFailed };
		} catch (err) {
			log.error("organization create failed", { err });
			const limitKey = organizationLimitKey(err);
			if (limitKey) {
				// Reached meanwhile (another tab). Better Auth's limit counts joined orgs too.
				void quotaQuery.refetch();
				setError(t(limitKey));
			} else if (isSlugTakenError(err)) {
				// A create race past checkSlug.
				setSlugError(t("organizations.list.slugTaken"));
			} else {
				setError(planGateMessage(err, t, "organizations.list.failed"));
			}
			return null;
		} finally {
			setIsPending(false);
		}
	}

	return {
		create,
		allowed,
		quota: quotaQuery.data,
		isPending,
		error,
		slugError,
		clearError: () => setError(null),
		clearSlugError: () => setSlugError(null),
	};
}
