/**
 * Enter/exit bookkeeping for animated lists. React drops a removed item
 * immediately, so an exit animation needs the item kept for its duration:
 * `reconcilePresence` diffs the rendered entries against the new items and
 * keeps removed ones in place as `exiting`; the hook (`usePresence`) drops
 * them once the exit animation has run.
 */
export type PresenceState = "entering" | "present" | "exiting";

export interface PresenceEntry<T> {
	key: string;
	item: T;
	state: PresenceState;
}

export function reconcilePresence<T>(
	previous: PresenceEntry<T>[] | null,
	allItems: readonly T[],
	getKey: (item: T) => string,
): PresenceEntry<T>[] {
	// One row per key: a duplicate (e.g. an optimistic copy of an item that is
	// already listed) would give React two children with the same key.
	const seen = new Set<string>();
	const items = allItems.filter((item) => {
		const key = getKey(item);
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});

	// First render: what is there was there — nothing animates in.
	if (previous === null) {
		return items.map((item) => ({
			key: getKey(item),
			item,
			state: "present",
		}));
	}

	const prevByKey = new Map(previous.map((e) => [e.key, e]));
	const nextKeys = new Set(items.map(getKey));
	const next: PresenceEntry<T>[] = items.map((item) => {
		const key = getKey(item);
		const before = prevByKey.get(key);
		// New, or still mid-enter → entering; back from exiting → present.
		const state: PresenceState = !before
			? "entering"
			: before.state === "entering"
				? "entering"
				: "present";
		return { key, item, state };
	});

	// Re-insert removed entries after their previous neighbour, so a row
	// leaves from where it was instead of jumping to the end.
	previous.forEach((entry, index) => {
		if (nextKeys.has(entry.key)) return;
		const exiting: PresenceEntry<T> = { ...entry, state: "exiting" };
		let anchor = -1;
		for (let i = index - 1; i >= 0; i--) {
			const neighbour = previous[i];
			if (!neighbour) continue;
			anchor = next.findIndex((e) => e.key === neighbour.key);
			if (anchor !== -1) break;
		}
		next.splice(anchor + 1, 0, exiting);
	});
	return next;
}
