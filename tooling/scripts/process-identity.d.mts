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
