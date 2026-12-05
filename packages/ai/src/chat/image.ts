import { mockImage } from "../providers/mock";

/** The image tool's name — offered to the model only with `image` on. */
export const IMAGE_TOOL = "generateImage";

/** An image the chat generated — inline data only, never a remote URL. */
export type ChatImage = { mediaType: string; url: string };

/**
 * Generates the image for the chat's image tool. The kit ships a demo
 * painter (a deterministic SVG scene from the prompt, no network, no
 * cost) — replace this function with a call to your image model and
 * return the image as a `data:` URL.
 */
export async function generateChatImage(prompt: string): Promise<ChatImage> {
	const { mediaType, base64 } = mockImage(prompt);
	return { mediaType, url: `data:${mediaType};base64,${base64}` };
}
