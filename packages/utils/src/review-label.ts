/**
 * Review tab label — dev only. `pnpm dev:session review` marks each review
 * tab with `window.name = "fuutu-review:[id label]"`; `window.name` survives
 * reloads and same-site navigation. Each app's `instrumentation-client.ts`
 * calls `keepReviewLabel()` in development, so the `[id label]` title prefix
 * stays on the tab in every browser (Orca's built-in browser has no
 * extensions; Chromium also has the review extension). Tabs without the
 * marker are left alone.
 */

const PREFIX = "fuutu-review:";
const TAG = /^\[[^\]\n\r]{1,80}\]$/;

/** The `[id label]` tag of a review tab, or null. */
export function reviewTagFromWindowName(name: string): string | null {
	if (!name.startsWith(PREFIX)) return null;
	const tag = name.slice(PREFIX.length);
	return TAG.test(tag) ? tag : null;
}

/** `[id label] Page title` — replaces an older `[…]` prefix, never doubles. */
export function labelTitle(title: string, tag: string): string {
	const rest = title.replace(/^\[[^\]]*\]\s*/, "");
	return rest ? `${tag} ${rest}` : tag;
}

type LabelTarget = {
	name: string;
	document: { title: string };
	/** Calls `fix` whenever the title may have changed; returns a stop function. */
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
