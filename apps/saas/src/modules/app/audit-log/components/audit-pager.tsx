"use client";

import { Button } from "@fuutu/ui";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";

/**
 * Cursor paging over a newest-first log: a stack of the cursors that led
 * to the current page. `reset()` when the filters change.
 */
export function useAuditCursor() {
	const [stack, setStack] = useState<string[]>([]);
	const reset = useCallback(() => setStack([]), []);
	return {
		cursor: stack.at(-1),
		page: stack.length + 1,
		older: (next: string) => setStack((s) => [...s, next]),
		newer: () => setStack((s) => s.slice(0, -1)),
		reset,
	};
}

export function AuditPager({
	pager,
	nextCursor,
}: {
	pager: ReturnType<typeof useAuditCursor>;
	nextCursor: string | null | undefined;
}) {
	const t = useTranslations("audit.view");
	if (pager.page === 1 && !nextCursor) return null;
	return (
		<div className="flex flex-wrap items-center justify-end gap-2">
			{pager.page > 2 ? (
				<Button variant="ghost" size="sm" onClick={pager.reset}>
					{t("newest")}
				</Button>
			) : null}
			<Button
				variant="outline"
				size="sm"
				disabled={pager.page === 1}
				onClick={pager.newer}
			>
				{t("newer")}
			</Button>
			<Button
				variant="outline"
				size="sm"
				disabled={!nextCursor}
				onClick={() => nextCursor && pager.older(nextCursor)}
			>
				{t("older")}
			</Button>
		</div>
	);
}
