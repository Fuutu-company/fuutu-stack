export type ServerStamp = { startedAt: number; head: string | null };
export type StaleReason = "slept" | "head-changed" | "unrecorded";
export function parseSysctlTime(
	value: string | null | undefined,
): number | null;
export function staleReasons(
	stamp: Partial<ServerStamp> | { startedAt: unknown } | null,
	now: {
		head: string | null;
		lastSleep: number | null;
		lastWake: number | null;
	},
): StaleReason[];
