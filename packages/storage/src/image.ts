/** Client-safe (no env, no SDK). No SVG: it can carry script; allow it only behind a server-side sanitiser. */

export const IMAGE_UPLOAD_TYPES = [
	"image/png",
	"image/jpeg",
	"image/webp",
	"image/gif",
	"image/avif",
] as const;

export type ImageUploadType = (typeof IMAGE_UPLOAD_TYPES)[number];

export function imageAccept(
	types: readonly ImageUploadType[] = IMAGE_UPLOAD_TYPES,
): string {
	return types.join(",");
}

function startsWith(bytes: Uint8Array, signature: number[], offset = 0) {
	if (bytes.length < offset + signature.length) return false;
	return signature.every((b, i) => bytes[offset + i] === b);
}

const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));

/** Type from the file signature; `File.type` only reflects the extension. */
export function sniffImageType(bytes: Uint8Array): ImageUploadType | null {
	if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
		return "image/png";
	}
	if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
	if (
		startsWith(bytes, ascii("GIF87a")) ||
		startsWith(bytes, ascii("GIF89a"))
	) {
		return "image/gif";
	}
	if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) {
		return "image/webp";
	}
	if (
		startsWith(bytes, ascii("ftypavif"), 4) ||
		startsWith(bytes, ascii("ftypavis"), 4)
	) {
		return "image/avif";
	}
	return null;
}

export type ImageUploadError = "tooLarge" | "unreadable" | "unsupported";

export type ReadImageUploadResult =
	| { ok: true; image: Blob; type: ImageUploadType }
	| { ok: false; error: ImageUploadError };

/**
 * Reads the file into memory before preview or upload. `unreadable` covers
 * online-only cloud files that never download. Use the returned `image`
 * for preview and upload, so a later read cannot fail.
 */
export async function readImageUpload(
	file: Blob,
	options: {
		maxBytes: number;
		allowed?: readonly ImageUploadType[];
		timeoutMs?: number;
	},
): Promise<ReadImageUploadResult> {
	const {
		maxBytes,
		allowed = IMAGE_UPLOAD_TYPES,
		timeoutMs = 15_000,
	} = options;
	if (file.size > maxBytes) return { ok: false, error: "tooLarge" };
	if (file.size === 0) return { ok: false, error: "unreadable" };

	let buffer: ArrayBuffer;
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		buffer = await Promise.race([
			file.arrayBuffer(),
			new Promise<never>((_, reject) => {
				timer = setTimeout(
					() => reject(new Error("read timed out")),
					timeoutMs,
				);
			}),
		]);
	} catch {
		return { ok: false, error: "unreadable" };
	} finally {
		clearTimeout(timer);
	}

	const type = sniffImageType(new Uint8Array(buffer));
	if (!type || !allowed.includes(type)) {
		return { ok: false, error: "unsupported" };
	}
	return { ok: true, image: new Blob([buffer], { type }), type };
}
