/** Resolves `false` instead of throwing (insecure origin, permission denied). */
export async function copyToClipboard(
	text: string,
	clipboard: Pick<Clipboard, "writeText"> | undefined = globalThis.navigator
		?.clipboard,
): Promise<boolean> {
	if (!clipboard) return false;
	try {
		await clipboard.writeText(text);
		return true;
	} catch {
		return false;
	}
}
