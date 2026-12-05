import type { StorageBucketAlias } from "@fuutu/storage";
import {
	IMAGE_UPLOAD_TYPES,
	type ImageUploadError,
	imageAccept,
	readImageUpload,
} from "@fuutu/storage/image";
import { orpc } from "@/utils/orpc";
import { orgLogoKey } from "./org-logo-key";

/** Largest logo the upload accepts (the bucket enforces it too). */
export const MAX_ORG_LOGO_SIZE = 5 * 1024 * 1024;

/** File types the logo picker offers — PNG, JPEG, WebP, GIF, AVIF (no SVG). */
export const ORG_LOGO_ACCEPT = imageAccept(IMAGE_UPLOAD_TYPES);

/** Message key (`organizations.settings.logo.<error>`) for a refused file. */
export function orgLogoErrorKey(
	error: ImageUploadError,
):
	| "organizations.settings.logo.tooLarge"
	| "organizations.settings.logo.unreadable"
	| "organizations.settings.logo.unsupported" {
	return `organizations.settings.logo.${error}`;
}

/**
 * Reads a picked logo into memory and checks size and type by its bytes.
 * Pick-time check: a file the browser cannot read (an online-only
 * OneDrive/iCloud file) is refused here instead of failing after the org
 * was created. Use the returned in-memory `logo` for the preview and the upload.
 */
export async function readOrgLogo(
	file: File,
): Promise<{ ok: true; logo: File } | { ok: false; error: ImageUploadError }> {
	const result = await readImageUpload(file, { maxBytes: MAX_ORG_LOGO_SIZE });
	if (!result.ok) return result;
	return {
		ok: true,
		logo: new File([result.image], file.name, { type: result.type }),
	};
}

/**
 * Uploads `logo` (from `readOrgLogo`) as the organization's logo
 * (presigned PUT into the `organization-logos` bucket) and stores the
 * proxied URL on the org. The org must exist first — the presign is
 * scoped to its id. Throws on any failure; callers decide whether that
 * blocks anything.
 */
export async function uploadOrganizationLogo(
	organizationId: string,
	logo: File,
): Promise<string> {
	const key = orgLogoKey(logo.name);
	const bucket: StorageBucketAlias = "organization-logos";
	const presigned = await orpc.storage.upload.createPresigned.call({
		bucket,
		key,
		contentType: logo.type,
		contentLength: logo.size,
		organizationId,
	});

	const putRes = await fetch(presigned.url, {
		method: "PUT",
		body: logo,
		headers: presigned.headers,
	});
	if (!putRes.ok) {
		throw new Error(`logo upload rejected: ${putRes.status}`);
	}

	const logoUrl = `/image-proxy/organization-logos/${organizationId}/${key}`;
	await orpc.organizations.update.call({ organizationId, logo: logoUrl });
	return logoUrl;
}
