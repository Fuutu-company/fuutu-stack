import { createLogger } from "@fuutu/logs";
import { type KnownPermission, PERMISSIONS } from "@fuutu/rbac";
import {
	resolveBucketAlias,
	type StorageBucketAlias,
	StorageBucketError,
	StorageInputError,
} from "@fuutu/storage";
import { ORPCError } from "@orpc/server";
import { requireOrgPermission } from "../../orpc/org-access";

const log = createLogger({ scope: "storage" });

function isStorageValidationError(
	e: unknown,
): e is StorageBucketError | StorageInputError {
	return e instanceof StorageBucketError || e instanceof StorageInputError;
}

/** Resolves a client bucket alias to the physical bucket; 400 when unknown. */
export function resolveBucketOrThrow(alias: string): string {
	try {
		return resolveBucketAlias(alias);
	} catch (e) {
		if (isStorageValidationError(e)) {
			log.warn("bucket resolution failed", { err: e });
			throw new ORPCError("BAD_REQUEST", { message: "Invalid bucket" });
		}
		throw e;
	}
}

/** Runs a storage call, mapping the provider's validation errors to 400 instead of a 500. */
export async function callStorageOrThrow<T>(fn: () => Promise<T>): Promise<T> {
	try {
		return await fn();
	} catch (e) {
		if (isStorageValidationError(e)) {
			log.warn("storage input rejected", { err: e });
			throw new ORPCError("BAD_REQUEST", {
				message: "Invalid storage request",
			});
		}
		throw e;
	}
}

/** Extra org permission for writes and deletes: shared org assets a plain member must not replace. */
export const BUCKET_WRITE_ORG_PERMISSION: Partial<
	Record<StorageBucketAlias, KnownPermission>
> = {
	"organization-logos": PERMISSIONS.ORGANIZATION.UPDATE,
};

export function requireBucketWriteAccess(
	alias: StorageBucketAlias,
	context: { membership?: { role: string | null | undefined } },
): void {
	const permission = BUCKET_WRITE_ORG_PERMISSION[alias];
	if (!permission) return;
	if (!context.membership) {
		throw new ORPCError("FORBIDDEN", {
			message: "This bucket is organization-scoped",
		});
	}
	requireOrgPermission(context.membership, permission);
}
