import { type ReactNode, ViewTransition } from "react";

/**
 * Route content transition (React `<ViewTransition>` + the browser View
 * Transitions API): on navigation the old page fades out fast and the new
 * one rises in. Wrap the content of a `page.tsx`, not a layout — layouts
 * persist across navigations, so enter/exit never fire there. Updates
 * inside the page (`default="none"`) do not animate. Browsers without the
 * API swap instantly; reduced motion zeroes the animation (motion.css).
 */
export function PageTransition({ children }: { children: ReactNode }) {
	return (
		<ViewTransition enter="motion-page" exit="motion-page" default="none">
			{children}
		</ViewTransition>
	);
}

/**
 * Route `loading.tsx` skeleton that fades out when the page arrives, and
 * the page side of it (`SkeletonReveal`): together a skeleton → content
 * crossfade instead of a hard swap.
 */
export function SkeletonExit({ children }: { children: ReactNode }) {
	return (
		<ViewTransition exit="motion-skeleton" default="none">
			{children}
		</ViewTransition>
	);
}
