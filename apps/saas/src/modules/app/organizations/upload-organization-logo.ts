import type { StorageBucketAlias } from "@fuutu/storage";
import { orpc } from "@/utils/orpc";
import { orgLogoKey } from "./org-logo-key";

/** Largest logo the upload accepts (the bucket enforces it too). */
export const MAX_ORG_LOGO_SIZE = 5 * 1024 * 1024;

/** File types the logo picker offers. */
export const ORG_LOGO_ACCEPT = "image/png,image/jpeg,image/webp";

/**
 * Uploads `file` as the organization's logo (presigned PUT into the
 * `organization-logos` bucket) and stores the proxied URL on the org.
 * The org must exist first — the presign is scoped to its id. Throws on
 * any failure; callers decide whether that blocks anything.
 */
export async function uploadOrganizationLogo(
	organizationId: string,
	file: File,
): Promise<string> {
	const key = orgLogoKey(file.name);
	const bucket: StorageBucketAlias = "organization-logos";
	const presigned = await orpc.storage.upload.createPresigned.call({
		bucket,
		key,
		contentType: file.type,
		contentLength: file.size,
		organizationId,
	});

	const putRes = await fetch(presigned.url, {
		method: "PUT",
		body: file,
		headers: presigned.headers,
	});
	if (!putRes.ok) {
		throw new Error(`logo upload rejected: ${putRes.status}`);
	}

	const logoUrl = `/image-proxy/organization-logos/${organizationId}/${key}`;
	await orpc.organizations.update.call({ organizationId, logo: logoUrl });
	return logoUrl;
}
