"use client";

import { authClient } from "@fuutu/auth/client";
import { Button } from "@fuutu/ui";
import { KeyRound, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { planGateMessage } from "@/lib/api-error";
import { ListSkeleton } from "@/modules/app/components/skeletons";

type Passkey = {
	id: string;
	name?: string | null;
	deviceType?: string | null;
	createdAt: string | Date;
};

export function PasskeysBlock() {
	const t = useTranslations();
	const [keys, setKeys] = useState<Passkey[]>([]);
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	const load = useCallback(async () => {
		setLoading(true);
		try {
			const res = await authClient.passkey.listUserPasskeys();
			setKeys((res.data ?? []) as Passkey[]);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	async function add() {
		setBusy("__add__");
		setError(null);
		try {
			const res = await authClient.passkey.addPasskey();
			if (
				res?.error &&
				"code" in res.error &&
				res.error.code === "SESSION_NOT_FRESH"
			) {
				setError(t("settings.passkeys.reauthRequired"));
			} else if (res?.error) {
				setError(planGateMessage(res.error, t, "settings.passkeys.failed"));
			}
			await load();
		} catch {
			setError(t("settings.passkeys.failed"));
		} finally {
			setBusy(null);
		}
	}

	async function remove(id: string) {
		setBusy(id);
		try {
			await authClient.passkey.deletePasskey({ id });
			await load();
		} finally {
			setBusy(null);
		}
	}

	return (
		<div className="space-y-5">
			<div className="flex items-start justify-between gap-4">
				<div>
					<h3 className="font-bold font-heading text-lg tracking-heading">
						{t("settings.passkeys.title")}
					</h3>
					<p className="text-muted-foreground text-sm">
						{t("settings.passkeys.description")}
					</p>
				</div>
				<Button
					size="sm"
					onClick={add}
					status={busy === "__add__" ? "pending" : "idle"}
					pendingLabel={t("settings.passkeys.adding")}
				>
					<KeyRound className="size-4" />
					{t("settings.passkeys.add")}
				</Button>
			</div>
			{error && (
				<div className="rounded-md bg-destructive/10 p-3 text-destructive text-sm">
					{error}
				</div>
			)}
			{loading ? (
				<ListSkeleton rows={1} action />
			) : keys.length === 0 ? (
				<p className="motion-reveal rounded-lg border border-dashed p-6 text-center text-muted-foreground text-sm">
					{t("settings.passkeys.none")}
				</p>
			) : (
				<ul className="motion-reveal divide-y overflow-hidden rounded-xl border">
					{keys.map((k) => (
						<li
							key={k.id}
							className="flex items-center justify-between gap-4 p-4"
						>
							<div className="flex items-center gap-3">
								<div className="flex shrink-0 items-center justify-center">
									<KeyRound className="size-5 text-muted-foreground" />
								</div>
								<div>
									<p className="font-medium text-sm">
										{k.name ??
											k.deviceType ??
											t("settings.passkeys.defaultName")}
									</p>
									<p className="text-muted-foreground text-xs" data-volatile>
										{t("settings.passkeys.addedOn", {
											date: new Date(k.createdAt).toLocaleDateString(),
										})}
									</p>
								</div>
							</div>
							<Button
								variant="ghost"
								size="sm"
								onClick={() => remove(k.id)}
								disabled={busy === k.id}
							>
								<Trash2 className="size-4" />
								<span className="sr-only">
									{t("settings.passkeys.removeSr")}
								</span>
							</Button>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}
