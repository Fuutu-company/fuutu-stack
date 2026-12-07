/** Bucket names come from env, so environments sharing one S3 service use their own buckets. Docs: storage/add-bucket */
import { env } from "@fuutu/env/saas";
import { IMAGE_UPLOAD_TYPES } from "./image";

export type StorageProviderId = "s3" | "supabase" | "noop";

export interface StorageBuckets {
	avatars: string;
	organizationLogos: string;
}

/**
 * Read access via `/image-proxy`. "owner": first key segment is the viewer's
 * user id or an org they can STORAGE.VIEW (system admins too). "signed-in": explicit opt-in.
 */
export type StorageReadAccess = "owner" | "signed-in";

export interface StorageConfig {
	provider: StorageProviderId;
	/** Logical → physical (env-driven). */
	buckets: StorageBuckets;
	/** Bytes, enforced at presign time. A new logical bucket won't compile without its cap. */
	maxUploadBytes: Record<keyof StorageBuckets, number>;
	/** Enforced at presign time. */
	allowedContentTypes: Record<keyof StorageBuckets, readonly string[]>;
	readAccess: Record<keyof StorageBuckets, StorageReadAccess>;
}

export const storageConfig: StorageConfig = {
	get provider(): StorageProviderId {
		return env.STORAGE_PROVIDER ?? "s3";
	},
	get buckets(): StorageBuckets {
		return {
			avatars: env.S3_BUCKET_AVATARS ?? "avatars",
			organizationLogos:
				env.S3_BUCKET_ORGANIZATION_LOGOS ?? "organization-logos",
		};
	},
	maxUploadBytes: {
		avatars: 5 * 1024 * 1024, // 5 MB
		organizationLogos: 5 * 1024 * 1024, // 5 MB
	},
	allowedContentTypes: {
		avatars: ["image/png", "image/jpeg", "image/webp"],
		// No SVG (see ./image.ts).
		organizationLogos: IMAGE_UPLOAD_TYPES,
	},
	readAccess: {
		// Avatars render next to names for other users.
		avatars: "signed-in",
		organizationLogos: "owner",
	},
};
