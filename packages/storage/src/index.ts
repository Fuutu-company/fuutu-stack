import type { StorageBuckets, StorageReadAccess } from "./config";
import { storageConfig } from "./config";
import { s3StorageProvider } from "./providers/s3";
import {
	noopStorageProvider,
	supabaseStorageProvider,
} from "./providers/skeletons";
import type { StorageProvider, StorageStreamResult } from "./types";

export {
	type StorageBuckets,
	type StorageConfig,
	type StorageProviderId,
	type StorageReadAccess,
	storageConfig,
} from "./config";
export { s3StorageProvider } from "./providers/s3";
export {
	noopStorageProvider,
	supabaseStorageProvider,
} from "./providers/skeletons";
export type {
	SignedDownloadInput,
	SignedUploadInput,
	SignedUploadResult,
	StorageObject,
	StorageProvider,
	StorageStreamResult,
} from "./types";

/**
 * The only bucket identifiers clients may send. The server maps them to the
 * physical buckets so clients cannot probe the real names.
 */
export const STORAGE_BUCKET_ALIASES = [
	"avatars",
	"organization-logos",
] as const;

export type StorageBucketAlias = (typeof STORAGE_BUCKET_ALIASES)[number];

const ALIAS_TO_LOGICAL: Record<StorageBucketAlias, keyof StorageBuckets> = {
	avatars: "avatars",
	"organization-logos": "organizationLogos",
};

function isStorageBucketAlias(alias: string): alias is StorageBucketAlias {
	return (STORAGE_BUCKET_ALIASES as readonly string[]).includes(alias);
}

export class StorageStreamUnavailableError extends Error {
	constructor(providerId: string) {
		super(
			`Storage provider '${providerId}' does not support object streaming.`,
		);
		this.name = "StorageStreamUnavailableError";
	}
}

/** Unknown alias, or a physical name not in `storageConfig.buckets`. */
export class StorageBucketError extends Error {
	constructor(bucket: string, message?: string) {
		super(
			message ??
				`Bucket "${bucket}" is not configured. Allowed: ${Object.values(storageConfig.buckets).join(", ")}.`,
		);
		this.name = "StorageBucketError";
	}
}

/** Path traversal (`..`) or a content type outside the bucket allowlist. */
export class StorageInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "StorageInputError";
	}
}

/** Throws `StorageBucketError` for an unknown alias. */
export function resolveBucketAlias(alias: string): string {
	if (!isStorageBucketAlias(alias)) {
		throw new StorageBucketError(alias);
	}
	return storageConfig.buckets[ALIAS_TO_LOGICAL[alias]];
}

/** Read access of an alias through the image proxy. */
export function resolveBucketReadAccess(alias: string): StorageReadAccess {
	if (!isStorageBucketAlias(alias)) {
		throw new StorageBucketError(alias);
	}
	return storageConfig.readAccess[ALIAS_TO_LOGICAL[alias]];
}

/**
 * Security gate: every procedure that takes `bucket` from client input must
 * call this, so clients cannot reach arbitrary S3 buckets.
 */
export function resolveBucket(bucket: string): string {
	const allowed = Object.values(storageConfig.buckets);
	if (!allowed.includes(bucket)) {
		throw new StorageBucketError(bucket);
	}
	return bucket;
}

function resolveLogicalBucketKey(bucket: string): keyof StorageBuckets {
	const matches = (
		Object.entries(storageConfig.buckets) as [keyof StorageBuckets, string][]
	).filter(([, physical]) => physical === bucket);
	const first = matches[0];
	if (!first) {
		throw new StorageBucketError(bucket);
	}
	// Two logical buckets on one physical name would get the wrong size/MIME policy.
	if (matches.length > 1) {
		throw new StorageBucketError(
			bucket,
			`Physical bucket "${bucket}" is mapped by multiple logical buckets (${matches
				.map(([logical]) => logical)
				.join(", ")}). Configure a distinct physical name per logical bucket.`,
		);
	}
	return first[0];
}

/** Upload-size cap (bytes); throws `StorageBucketError` for an unknown bucket. */
export function resolveMaxUploadBytes(bucket: string): number {
	return storageConfig.maxUploadBytes[resolveLogicalBucketKey(bucket)];
}

/** Allowed upload MIME types; throws `StorageBucketError` for an unknown bucket. */
export function resolveAllowedContentTypes(bucket: string): readonly string[] {
	return storageConfig.allowedContentTypes[resolveLogicalBucketKey(bucket)];
}

/** SigV4 hard cap: S3 rejects longer presigned URLs on use. */
const SIGV4_MAX_EXPIRES_IN_SECONDS = 604_800;

function assertSafeKey(key: string): void {
	if (!key) {
		throw new StorageInputError("Storage key must not be empty.");
	}
	if (key.includes("..")) {
		throw new StorageInputError(`Storage key "${key}" must not contain "..".`);
	}
}

function assertExpiresInSeconds(expiresInSeconds: number | undefined): void {
	if (
		expiresInSeconds !== undefined &&
		expiresInSeconds > SIGV4_MAX_EXPIRES_IN_SECONDS
	) {
		throw new StorageInputError(
			`expiresInSeconds must not exceed ${SIGV4_MAX_EXPIRES_IN_SECONDS} (SigV4 hard cap).`,
		);
	}
}

/**
 * Input guards at package level, so direct callers of `@fuutu/storage` are
 * checked too — incl. a bounded contentLength, so no unbounded presigned PUT.
 */
function guardStorageProvider(provider: StorageProvider): StorageProvider {
	const guarded: StorageProvider = {
		...provider,
		getSignedUploadUrl: async (input) => {
			resolveBucket(input.bucket);
			assertSafeKey(input.key);
			const allowed = resolveAllowedContentTypes(input.bucket);
			if (!allowed.includes(input.contentType)) {
				throw new StorageInputError(
					`Content type "${input.contentType}" is not allowed for bucket "${input.bucket}".`,
				);
			}
			const maxBytes = resolveMaxUploadBytes(input.bucket);
			if (
				input.contentLength === undefined ||
				!Number.isInteger(input.contentLength) ||
				input.contentLength <= 0 ||
				input.contentLength > maxBytes
			) {
				throw new StorageInputError(
					`contentLength must be a positive integer not exceeding ${maxBytes} bytes for bucket "${input.bucket}".`,
				);
			}
			assertExpiresInSeconds(input.expiresInSeconds);
			// Fail closed: pin the bucket cap when the caller set none (copy, never mutate input).
			return provider.getSignedUploadUrl({
				...input,
				maxSizeBytes: input.maxSizeBytes ?? maxBytes,
			});
		},
		getSignedDownloadUrl: async (input) => {
			resolveBucket(input.bucket);
			assertSafeKey(input.key);
			assertExpiresInSeconds(input.expiresInSeconds);
			return provider.getSignedDownloadUrl(input);
		},
		deleteObject: async (bucket, key) => {
			resolveBucket(bucket);
			assertSafeKey(key);
			return provider.deleteObject(bucket, key);
		},
		listObjects: async (bucket, prefix) => {
			resolveBucket(bucket);
			if (prefix !== undefined) {
				assertSafeKey(prefix);
			}
			return provider.listObjects(bucket, prefix);
		},
	};
	const getStream = provider.getObjectStream;
	if (getStream) {
		guarded.getObjectStream = async (bucket, key) => {
			resolveBucket(bucket);
			assertSafeKey(key);
			return getStream.call(provider, bucket, key);
		};
	}
	return guarded;
}

/** The active provider, wrapped with the input guards; unknown ids throw. */
export function resolveStorageProvider(): StorageProvider {
	const providerId = storageConfig.provider;
	switch (providerId) {
		case "s3":
			return guardStorageProvider(s3StorageProvider);
		case "supabase":
			return guardStorageProvider(supabaseStorageProvider);
		case "noop":
			return guardStorageProvider(noopStorageProvider);
		default:
			throw new Error(`[storage] unknown provider "${providerId}".`);
	}
}

/** Only s3 streams; other providers throw so the image proxy returns 502. */
export async function getObjectStream(
	bucket: string,
	key: string,
): Promise<StorageStreamResult | null> {
	const provider = resolveStorageProvider();
	if (!provider.getObjectStream) {
		throw new StorageStreamUnavailableError(provider.id);
	}
	return provider.getObjectStream(bucket, key);
}
