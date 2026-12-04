"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Monitor, Smartphone } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { AuditEvent } from "@/modules/app/audit-log/components/audit-event";
import {
	AuditPager,
	useAuditCursor,
} from "@/modules/app/audit-log/components/audit-pager";
import { orpc } from "@/utils/orpc";

const PAGE_SIZE = 20;

/**
 * The signed-in user's own security trail (`activity.security`): sign-ins
 * with IP and device, password, 2FA, passkey, session and API-key events.
 */
export function SecurityActivityBlock() {
	const t = useTranslations("audit");
	const tCommon = useTranslations("common");
	const format = useFormatter();
	const pager = useAuditCursor();
	const query = useQuery({
		...orpc.activity.security.queryOptions({
			input: { cursor: pager.cursor, take: PAGE_SIZE },
		}),
		placeholderData: keepPreviousData,
	});
	const data = query.data;

	return (
		<div className="space-y-5" data-testid="security-activity">
			<div>
				<h3 className="font-bold font-heading text-lg tracking-heading">
					{t("securityActivity.title")}
				</h3>
				<p className="text-muted-foreground text-sm">
					{t("securityActivity.description")}
				</p>
			</div>
			{query.isError ? (
				<p role="alert" className="text-destructive text-sm">
					{t("view.loadError")}
				</p>
			) : !data ? (
				<p className="text-muted-foreground text-sm">{t("view.loading")}</p>
			) : data.items.length === 0 ? (
				<p className="text-muted-foreground text-sm">{t("view.empty")}</p>
			) : (
				<ul className="divide-y overflow-hidden rounded-xl border">
					{data.items.map((row) => {
						const Icon = /iPhone|Android|Mobile/i.test(row.userAgent ?? "")
							? Smartphone
							: Monitor;
						return (
							<li
								key={row.id}
								className="flex items-start justify-between gap-4 p-4"
							>
								<div className="flex min-w-0 items-start gap-3">
									<Icon
										aria-hidden
										className="mt-0.5 size-5 shrink-0 text-muted-foreground"
									/>
									<div className="min-w-0 space-y-1 text-sm">
										<AuditEvent eventId={row.eventId} outcome={row.outcome} />
										<p
											className="line-clamp-1 break-all text-muted-foreground text-xs"
											data-volatile
										>
											{row.ip ?? tCommon("notAvailable")}
											{row.userAgent ? ` · ${row.userAgent}` : null}
										</p>
									</div>
								</div>
								<time
									dateTime={new Date(row.createdAt).toISOString()}
									className="shrink-0 whitespace-nowrap text-muted-foreground text-xs"
									data-volatile
								>
									{format.dateTime(row.createdAt, {
										dateStyle: "medium",
										timeStyle: "short",
									})}
								</time>
							</li>
						);
					})}
				</ul>
			)}
			<AuditPager pager={pager} nextCursor={data?.nextCursor} />
		</div>
	);
}
