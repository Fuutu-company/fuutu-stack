/**
 * Dev only: keeps the `[id label]` title prefix of review tabs, which
 * `pnpm dev:session review` marks via `window.name` (survives reloads).
 * Docs: coding-agents/review-handover
 */

const PREFIX = "fuutu-review:";
const TAG = /^\[[^\]\n\r]{1,80}\]$/;

/** The `[id label]` tag of a review tab, or null. */
export function reviewTagFromWindowName(name: string): string | null {
	if (!name.startsWith(PREFIX)) return null;
	const tag = name.slice(PREFIX.length);
	return TAG.test(tag) ? tag : null;
}

/** Replaces an older `[…]` prefix, never doubles. */
export function labelTitle(title: string, tag: string): string {
	const rest = title.replace(/^\[[^\]]*\]\s*/, "");
	return rest ? `${tag} ${rest}` : tag;
}

type LabelTarget = {
	name: string;
	document: { title: string };
	observe: (fix: () => void) => () => void;
};

const browserTarget = (): LabelTarget => ({
	name: window.name,
	document,
	observe: (fix) => {
		const observer = new MutationObserver(fix);
		observer.observe(document.head, {
			subtree: true,
			childList: true,
			characterData: true,
		});
		return () => observer.disconnect();
	},
});

/** Keeps the review tag on the title; null when this tab is no review tab. */
export function keepReviewLabel(
	target: LabelTarget = browserTarget(),
): (() => void) | null {
	const tag = reviewTagFromWindowName(target.name);
	if (!tag) return null;
	const fix = () => {
		const next = labelTitle(target.document.title, tag);
		if (target.document.title !== next) target.document.title = next;
	};
	fix();
	return target.observe(fix);
}
