"use client";

import { createLogger } from "@fuutu/logs";
import { useEffect, useState } from "react";

import { orpc } from "@/utils/orpc";

const log = createLogger({ scope: "use-topup-packages" });

export type TopupPackage = Awaited<
	ReturnType<typeof orpc.payments.topupPackages.list.call>
>["packages"][number];

/**
 * The purchasable top-up packages (price configured), loaded once per page.
 * `null` while loading — a card must not flash "not configured" before the
 * list arrives. A failed load counts as "none purchasable".
 */
export function useTopupPackages(): TopupPackage[] | null {
	const [packages, setPackages] = useState<TopupPackage[] | null>(null);

	useEffect(() => {
		let cancelled = false;
		orpc.payments.topupPackages.list
			.call()
			.then((result) => {
				if (!cancelled) setPackages(result.packages ?? []);
			})
			.catch((err: unknown) => {
				log.warn("failed to load topup packages", { err });
				if (!cancelled) setPackages([]);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	return packages;
}
