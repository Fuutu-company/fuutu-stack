"use client";

import { createLogger } from "@fuutu/logs";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { orpc } from "@/utils/orpc";
import { adminErrorKey } from "./admin-error";

const log = createLogger({ scope: "admin-actions" });

export function useAdminAction<TVars, TResult = unknown>(options: {
	mutationFn: (vars: TVars) => Promise<TResult>;
	/** Key under `admin.*`; a function picks it from the result. */
	successKey: string | ((result: TResult) => { key: string; warn?: boolean });
	onSuccess?: () => void;
	/** Full navigation (new cookies): cancel admin queries, a refetch would 403. */
	navigatesAway?: boolean;
	errorMessage?: (error: unknown) => string | null;
}) {
	const t = useTranslations("admin");
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: options.mutationFn,
		onSuccess: async (result) => {
			const outcome =
				typeof options.successKey === "function"
					? options.successKey(result)
					: { key: options.successKey, warn: false };
			if (outcome.warn) toast.warning(t(outcome.key));
			else toast.success(t(outcome.key));
			if (options.navigatesAway) {
				await queryClient.cancelQueries({ queryKey: orpc.admin.key() });
			} else {
				await queryClient.invalidateQueries({ queryKey: orpc.admin.key() });
			}
			options.onSuccess?.();
		},
		onError: (error) => {
			log.error("admin action failed", { err: error });
			toast.error(
				options.errorMessage?.(error) ?? t(`errors.${adminErrorKey(error)}`),
			);
		},
	});
}
