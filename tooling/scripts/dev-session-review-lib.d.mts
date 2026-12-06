export const APPS: string[];
export const WINDOW_NAME_PREFIX: string;
export type ReviewPersona = {
	key: string;
	label: string;
	email: string | null;
	password: string | null;
};
export type ReviewTab = {
	id: string;
	label: string;
	tag: string;
	url: string;
	viewport: "desktop" | "mobile";
	click: { role: string; name: string } | null;
	check: string;
};
export type Review = {
	title: string;
	lang: "en" | "de";
	windows: { persona: ReviewPersona; tabs: ReviewTab[] }[];
};
export class ManifestError extends Error {
	issues: string[];
}
export function parseManifest(
	input: unknown,
	opts: {
		origins: Record<string, string>;
		admin: { email: string; password: string };
		member: { email: string; password: string };
	},
): Review;
export function prefixTitle(title: string, tag: string): string;
export function browserName(
	title: string,
	persona: { key: string; label: string },
): string;
export function windowNameFor(tag: string): string;
export function tagFromWindowName(name: unknown): string | null;
export function checkTable(review: Review): string;
export function wantsForeground(
	env?: Record<string, string | undefined>,
): boolean;
export function launchCommand(o: {
	executable: string;
	args: string[];
	platform: string;
	foreground: boolean;
}): { command: string; args: string[]; background: boolean };
export function targetParams(o: {
	url: string;
	newWindow?: boolean;
	foreground?: boolean;
}): { url: string; newWindow: boolean; background: boolean };
export const BROWSER_TARGETS: string[];
export function browserTarget(
	env?: Record<string, string | undefined>,
): "orca" | "chromium";
export function profileLabel(persona: { key: string; label: string }): string;
export function reviewChecklist(review: Review): string;
export function readChecklist(
	markdown: string,
): { id: string; done: boolean; note: string }[];
