export type ConversationGroup =
	| "today"
	| "yesterday"
	| "previous7"
	| "previous30"
	| "older";

export const CONVERSATION_GROUPS: readonly ConversationGroup[] = [
	"today",
	"yesterday",
	"previous7",
	"previous30",
	"older",
];

const DAY = 24 * 60 * 60 * 1000;

/** The date group of a conversation, by its last activity (local time). */
export function groupOf(
	updatedAt: string | Date,
	now: Date,
): ConversationGroup {
	const startOfToday = new Date(now);
	startOfToday.setHours(0, 0, 0, 0);
	const time = new Date(updatedAt).getTime();
	const today = startOfToday.getTime();
	if (time >= today) return "today";
	if (time >= today - DAY) return "yesterday";
	if (time >= today - 7 * DAY) return "previous7";
	if (time >= today - 30 * DAY) return "previous30";
	return "older";
}

/** Items grouped by date, newest group first, empty groups left out. */
export function groupConversations<T extends { updatedAt: string | Date }>(
	items: T[],
	now: Date = new Date(),
): Array<{ group: ConversationGroup; items: T[] }> {
	const byGroup = new Map<ConversationGroup, T[]>();
	for (const item of items) {
		const group = groupOf(item.updatedAt, now);
		byGroup.set(group, [...(byGroup.get(group) ?? []), item]);
	}
	return CONVERSATION_GROUPS.map((group) => ({
		group,
		items: byGroup.get(group) ?? [],
	})).filter((g) => g.items.length > 0);
}
