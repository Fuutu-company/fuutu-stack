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
type Env = Record<string, string | undefined>;
/** What every adapter gets from `pnpm dev:session`. */
export type BrowserContext = {
	/** Project root (this checkout or worktree). */
	root: string;
	/** Port slot: `urls.saas`, `urls.marketing`, `urls.docs`, `urls.mailPreview`, `slot`, `name`. */
	project: {
		name: string;
		slot: number;
		urls: Record<string, string>;
		ports: Record<string, number>;
	};
	/** Session tabs to open: Marketing, Docs, SaaS (sign the SaaS one in as `login`). */
	apps: { name: string; url: string; port: number }[];
	/** Seeded dev admin. */
	login: { email: string; password: string };
	/** `.fuutu/session/review.md` — the reviewer's checklist, written before openReview. */
	checklistPath: string;
	/** Seeds the dev accounts (`pnpm db:seed`) — call it when a sign-in returns 401. */
	seed: () => void;
	log: (message: string) => void;
};
/**
 * A browser for `pnpm dev:session` and its review handover. Built in: `orca`
 * and `chromium`; add your own in `tooling/scripts/app-browsers.mjs`.
 */
export type BrowserAdapter = {
	/** `FUUTU_BROWSER` value: lowercase letters, digits, `-`. */
	name: string;
	/** One line for `pnpm dev:session status`. */
	describe: (ctx: BrowserContext) => string | Promise<string>;
	/** `FUUTU_BROWSER=auto` picks the first adapter that returns true. */
	detect: (env: Env) => boolean;
	/** Open the session tabs (runs after the apps are up; must be idempotent). */
	ensureSession: (ctx: BrowserContext) => void | Promise<void>;
	/** One tab per review item, signed in as its persona (`persona.email` null = signed out). */
	openReview: (review: Review, ctx: BrowserContext) => void | Promise<void>;
	/** Close what openReview opened; false when nothing was open. */
	closeReview: (ctx: BrowserContext) => boolean | Promise<boolean>;
	/** Optional: close the session tabs/browser on `pnpm dev:session stop`. */
	stopSession?: (ctx: BrowserContext) => void | Promise<void>;
};
export function isOrca(env?: Env): boolean;
export function checkAdapters(adapters: unknown[]): BrowserAdapter[];
export function pickBrowser(
	adapters: BrowserAdapter[],
	env?: Env,
): BrowserAdapter;
export function profileLabel(persona: { key: string; label: string }): string;
export function reviewChecklist(review: Review): string;
export function readChecklist(
	markdown: string,
): { id: string; done: boolean; note: string }[];
