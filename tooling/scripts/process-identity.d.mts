export type PsRow = { pid: number; pgid: number; command: string };
export type Identity = { ok: boolean; reason: string };
export function psList(): string;
export function parsePs(output: string): PsRow[];
export function devGroupIsOurs(o: {
	pid: number;
	root: string;
	ps?: () => string;
}): Identity;
export function browserIsOurs(o: {
	pid: number;
	profile: string;
	ps?: () => string;
}): Identity;
export function bundlePlistEdits(o: {
	name: string;
	id: string;
	icon: boolean;
}): string[][];
export const HOST_TREE_TAGS: string[];
export function detachedEnv(
	env: Record<string, string | undefined>,
): Record<string, string | undefined>;
