import type {
	BrowserAdapter,
	BrowserContext,
	Review,
} from "./dev-session-review-lib.d.mts";

type OrcaRunner = (args: string[]) => {
	stdout?: string;
	stderr?: string;
	error?: (Error & { code?: string }) | null;
};
export function useOrcaRunner(runner: OrcaRunner | null): void;
export function orca(args: string[]): unknown;
export function ensureProfile(persona: { key: string; label: string }): string;
export function planSessionTabs(input: {
	apps: { name: string; url: string }[];
	tabs: {
		browserPageId: string;
		url?: string;
		title?: string;
		profileId?: string;
	}[];
	known?: Record<string, string>;
	reviewPages?: string[];
	profile?: string;
}): { keep: Record<string, string | null>; close: string[] };
export function ensureOrcaSession(ctx: BrowserContext): void;
export const REVIEW_SPLIT: "right";
export type OrcaReviewStep = {
	persona: Review["windows"][number]["persona"];
	tab: Review["windows"][number]["tabs"][number];
	signIn: boolean;
	split: typeof REVIEW_SPLIT;
};
export function planOrcaReview(review: Review): {
	checklist: "left";
	tabs: OrcaReviewStep[];
};
export function openOrcaReview(review: Review, ctx: BrowserContext): void;
export function closeOrcaReview(
	ctx: Pick<BrowserContext, "root" | "log">,
): boolean;
export const orcaBrowser: BrowserAdapter;
