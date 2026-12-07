/**
 * Places app extras into a kit-owned list: `after: "<key>"` places an extra
 * behind that item (or at the end); a duplicate key throws. `base` is not mutated.
 */
export function insertAfter<T>(
	base: readonly T[],
	extras: readonly { after?: string; item: T }[],
	keyOf: (item: T) => string,
): T[] {
	const result = [...base];
	const keys = new Set(result.map(keyOf));
	// Later extras on the same anchor land behind earlier ones.
	const lastPlaced = new Map<string, string>();

	for (const { after, item } of extras) {
		const itemKey = keyOf(item);
		if (keys.has(itemKey)) {
			throw new Error(`insertAfter: duplicate key "${itemKey}"`);
		}
		keys.add(itemKey);

		const anchor =
			after === undefined ? undefined : (lastPlaced.get(after) ?? after);
		const index =
			anchor === undefined ? -1 : result.findIndex((i) => keyOf(i) === anchor);
		if (after === undefined || index === -1) {
			result.push(item);
			continue;
		}
		result.splice(index + 1, 0, item);
		lastPlaced.set(after, itemKey);
	}
	return result;
}
