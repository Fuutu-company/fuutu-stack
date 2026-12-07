import type { StorageProvider } from "../types";

/** Stubs fail loudly on first call instead of dropping uploads. */
function makeSkeleton(id: string): StorageProvider {
	// Async, so callers get a rejected promise, never a synchronous throw.
	const notImpl = (fn: string) => async () => {
		throw new Error(
			`[storage:${id}] ${fn}() not implemented — skeleton provider.`,
		);
	};
	return {
		id,
		getSignedUploadUrl: notImpl("getSignedUploadUrl"),
		getSignedDownloadUrl: notImpl("getSignedDownloadUrl"),
		deleteObject: notImpl("deleteObject"),
		listObjects: notImpl("listObjects"),
	};
}

export const supabaseStorageProvider = makeSkeleton("supabase");
export const noopStorageProvider = makeSkeleton("noop");
