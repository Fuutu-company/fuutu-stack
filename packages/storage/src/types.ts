/** Uploads only via presigned URLs, so the app never proxies bytes on write. Docs: storage */

export interface SignedUploadInput {
	bucket: string;
	/** E.g. `avatars/user-123.webp`. */
	key: string;
	/** Content-Type the uploader must send. */
	contentType: string;
	/** Bytes. Providers MUST bind it to the presigned URL so S3 rejects any other length. */
	contentLength?: number;
	/** Validation cap only: presigned PUTs pin an exact length, so `contentLength` is required with it. */
	maxSizeBytes?: number;
	/** Default 600; SigV4 caps it at 604800 (7 days). */
	expiresInSeconds?: number;
}

export interface SignedDownloadInput {
	bucket: string;
	key: string;
	/** Default 600; SigV4 caps it at 604800 (7 days). */
	expiresInSeconds?: number;
}

export interface SignedUploadResult {
	url: string;
	/** The client MUST send these. */
	headers: Record<string, string>;
	/** Ms epoch. */
	expiresAt: number;
}

export interface StorageObject {
	key: string;
	size: number;
	lastModified: Date;
}

export interface StorageStreamResult {
	body: ReadableStream<Uint8Array>;
	contentType: string | null;
	contentLength: number | null;
}

export interface StorageProvider {
	readonly id: string;
	getSignedUploadUrl(input: SignedUploadInput): Promise<SignedUploadResult>;
	getSignedDownloadUrl(input: SignedDownloadInput): Promise<string>;
	deleteObject(bucket: string, key: string): Promise<void>;
	listObjects(bucket: string, prefix?: string): Promise<StorageObject[]>;
	getObjectStream?(
		bucket: string,
		key: string,
	): Promise<StorageStreamResult | null>;
}
