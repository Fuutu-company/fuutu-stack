import { useEffect, useRef } from "react";

const DEBOUNCE_MS = 300;

/** Only the latest `onCommit` is called; it may change every render. */
export function useDebouncedCommit(
	draft: string,
	committed: string,
	onCommit: (value: string) => void,
	enabled = true,
): void {
	const onCommitRef = useRef(onCommit);
	useEffect(() => {
		onCommitRef.current = onCommit;
	});

	useEffect(() => {
		if (!enabled || draft.trim() === committed) return;
		const timer = setTimeout(
			() => onCommitRef.current(draft.trim()),
			DEBOUNCE_MS,
		);
		return () => clearTimeout(timer);
	}, [draft, committed, enabled]);
}
