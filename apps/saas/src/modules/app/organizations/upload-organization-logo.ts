import type { StorageBucketAlias } from "@fuutu/storage";
import {
	IMAGE_UPLOAD_TYPES,
	type ImageUploadError,
	imageAccept,
	readImageUpload,
} from "@fuutu/storage/image";
import { orpc } from "@/utils/orpc";
import { orgLogoKey } from "./org-logo-key";

/** The bucket enforces it too. */
export const MAX_ORG_LOGO_SIZE = 5 * 1024 * 1024;

/** No SVG. */
export const ORG_LOGO_ACCEPT = imageAccept(IMAGE_UPLOAD_TYPES);

export function orgLogoErrorKey(
	error: ImageUploadError,
):
	| "organizations.settings.logo.tooLarge"
	| "organizations.settings.logo.unreadable"
	| "organizations.settings.logo.unsupported" {
	return `organizations.settings.logo.${error}`;
}

/** Checks size and type by bytes at pick time, so an unreadable file fails before the org exists. */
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

/** The org must exist first (the presign is scoped to its id). Throws on failure. */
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
