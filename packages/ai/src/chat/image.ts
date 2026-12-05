import { generateImage } from "ai";

/** The image tool's name — offered to the model only with `image` on. */
export const IMAGE_TOOL = "generateImage";

/** An image the chat generated — inline data only, never a remote URL. */
export type ChatImage = { mediaType: string; url: string };

/** Formats the chat shows and stores (the demo painter draws SVG). */
const IMAGE_TYPES = new Set([
	"image/png",
	"image/jpeg",
	"image/webp",
	"image/gif",
	"image/svg+xml",
]);

/**
 * Generates the image for the chat's image tool with the configured image
 * model (`aiConfig.image`, any AI SDK image model through `generateImage`)
 * and returns it as a `data:` URL — stored with the message like an
 * attachment, never as a link to the provider.
 */
export async function generateChatImage(
	prompt: string,
	options: { abortSignal?: AbortSignal } = {},
): Promise<ChatImage> {
	// Loaded on use: the resolver reads env, `@fuutu/ai/chat` stays env-free.
	const [{ resolveImageModel }, { aiConfig }] = await Promise.all([
		import("../image"),
		import("../config"),
	]);
	const model = resolveImageModel();
	if (!model) throw new Error("Image generation is not configured");
	const { image } = await generateImage({
		model,
		prompt,
		n: 1,
		abortSignal: options.abortSignal,
	});
	// The SDK sniffs the type from the bytes; SVG has no signature.
	const head = new TextDecoder().decode(image.uint8Array.slice(0, 64));
	const mediaType = /^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/.test(head)
		? "image/svg+xml"
		: image.mediaType;
	if (!IMAGE_TYPES.has(mediaType)) {
		throw new Error(`Unsupported image type: ${mediaType}`);
	}
	if (image.uint8Array.byteLength > aiConfig.chatMaxImageBytes) {
		throw new Error("The generated image is too large");
	}
	return { mediaType, url: `data:${mediaType};base64,${image.base64}` };
}
