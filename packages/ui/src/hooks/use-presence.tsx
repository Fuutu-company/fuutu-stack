"use client";

import type * as React from "react";
import { useEffect, useRef, useState } from "react";
import { motionDuration } from "../lib/motion";
import { type PresenceEntry, reconcilePresence } from "../lib/presence";

/**
 * Animated list membership without an animation library. Returns the items
 * to render, each with `state` ("entering" | "present" | "exiting"): put it
 * on the row as `data-presence` next to the `motion-row` utility. Removed
 * items stay rendered as "exiting" for `--duration-fast`, new ones are
 * "entering" for `--duration-spring`. The first render never animates.
 *
 *   const rows = usePresence(members, (m) => m.id);
 *   rows.map(({ key, item, state }) => (
 *     <li key={key} data-presence={state} className="motion-row">
 *       <div className="min-h-0 overflow-hidden">…</div>
 *     </li>
 *   ));
 */
export function usePresence<T>(
	items: readonly T[],
	getKey: (item: T) => string,
	/** Element whose motion tokens apply (a `[data-motion="off"]` subtree). */
	scope?: React.RefObject<Element | null>,
): PresenceEntry<T>[] {
	const [entries, setEntries] = useState<PresenceEntry<T>[]>(() =>
		reconcilePresence(null, items, getKey),
	);
	const getKeyRef = useRef(getKey);
	getKeyRef.current = getKey;

	useEffect(() => {
		setEntries((previous) => {
			const next = reconcilePresence(previous, items, getKeyRef.current);
			// Callers often pass a fresh array each render (sorted, filtered):
			// keep the old state when nothing changed, or this would loop.
			const same =
				next.length === previous.length &&
				next.every(
					(e, i) =>
						e.key === previous[i]?.key &&
						e.state === previous[i]?.state &&
						e.item === previous[i]?.item,
				);
			return same ? previous : next;
		});
	}, [items]);

	const hasExiting = entries.some((e) => e.state === "exiting");
	const hasEntering = entries.some((e) => e.state === "entering");

	useEffect(() => {
		if (!hasExiting) return;
		const timer = setTimeout(
			() =>
				setEntries((current) => current.filter((e) => e.state !== "exiting")),
			motionDuration("--duration-fast", 150, scope?.current),
		);
		return () => clearTimeout(timer);
	}, [hasExiting, scope]);

	useEffect(() => {
		if (!hasEntering) return;
		const timer = setTimeout(
			() =>
				setEntries((current) =>
					current.map((e) =>
						e.state === "entering" ? { ...e, state: "present" } : e,
					),
				),
			motionDuration("--duration-spring", 380, scope?.current),
		);
		return () => clearTimeout(timer);
	}, [hasEntering, scope]);

	return entries;
}
