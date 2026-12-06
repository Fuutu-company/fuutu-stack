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
export function ensureOrcaSession(ctx: BrowserContext): void;
export function openOrcaReview(review: Review, ctx: BrowserContext): void;
export function closeOrcaReview(
	ctx: Pick<BrowserContext, "root" | "log">,
): boolean;
export const orcaBrowser: BrowserAdapter;
