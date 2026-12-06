"use client";

import { Button, Card, CardContent, PageHeader } from "@fuutu/ui";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { Download, ScrollText } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { toast } from "sonner";
import { orpc } from "@/utils/orpc";
import { downloadCsv } from "../download-csv";
import { AuditEntry } from "./audit-entry";
import { AuditActor } from "./audit-event";
import {
	AuditDateFilter,
	AuditDateRangeError,
	AuditSelectFilter,
	isDateRangeInvalid,
	parseDay,
	useCategoryOptions,
	useOutcomeOptions,
} from "./audit-log-filters";
import { AuditPager, useAuditCursor } from "./audit-pager";

/** What an organization's log can contain. */
const ORG_CATEGORIES = [
	"members",
	"invitations",
	"organizations",
	"billing",
	"apiKeys",
	"webhooks",
	"auth",
	"security",
	"storage",
	"mcp",
	"api",
	"audit",
] as const;
type OrgCategory = (typeof ORG_CATEGORIES)[number];
type Outcome = "success" | "failure" | "denied";

const PAGE_SIZE = 25;
const th =
	"whitespace-nowrap px-4 py-3 text-left font-semibold text-muted-foreground text-xs";

type Filters = {
	category: string;
	outcome: string;
	actor: string;
	from: string;
	to: string;
};
const NO_FILTERS: Filters = {
	category: "",
	outcome: "",
	actor: "",
	from: "",
	to: "",
};

export function OrgAuditLog({
	organizationId,
	slug,
	title,
	retentionNote,
	members,
	showIp,
}: {
	organizationId: string;
	slug: string;
	title: string;
	retentionNote?: string;
	members: readonly { userId: string; name: string }[];
	showIp: boolean;
}) {
	const t = useTranslations("audit.view");
	const tCommon = useTranslations("common");
	const format = useFormatter();
	const [filters, setFilters] = useState<Filters>(NO_FILTERS);
	const pager = useAuditCursor();
	const categoryOptions = useCategoryOptions(ORG_CATEGORIES);
	const outcomeOptions = useOutcomeOptions();

	const query = {
		organizationId,
		categories: filters.category
			? [filters.category as OrgCategory]
			: undefined,
		outcome: (filters.outcome || undefined) as Outcome | undefined,
		actorUserId: filters.actor || undefined,
		from: parseDay(filters.from, false),
		to: parseDay(filters.to, true),
	};

	const list = useQuery({
		...orpc.organizations.auditLogs.list.queryOptions({
			input: { ...query, cursor: pager.cursor, take: PAGE_SIZE },
		}),
		placeholderData: keepPreviousData,
	});

	const exportLog = useMutation({
		...orpc.organizations.auditLogs.export.mutationOptions(),
		onSuccess: (result) => {
			downloadCsv(
				result.csv,
				`audit-log-${slug}-${new Date().toISOString().slice(0, 10)}.csv`,
			);
			if (result.truncated) {
				toast.warning(t("exportTruncated", { rows: result.rows }));
			} else {
				toast.success(t("exported", { rows: result.rows }));
			}
		},
		onError: () => toast.error(t("exportFailed")),
	});

	// New filters start from the newest entry again.
	const set = (key: keyof Filters) => (value: string) => {
		pager.reset();
		setFilters((current) => ({ ...current, [key]: value }));
	};
	const hasFilters = Object.values(filters).some((value) => value !== "");
	const rangeErrorId = useId();
	const rangeInvalid = isDateRangeInvalid(filters.from, filters.to);
	const data = list.data;

	return (
		<div className="space-y-6">
			<PageHeader
				variant="compact"
				title={title}
				actions={
					<Button
						variant="outline"
						size="sm"
						disabled={exportLog.isPending}
						onClick={() => exportLog.mutate(query)}
						data-testid="audit-log-export"
					>
						<Download />
						{exportLog.isPending ? t("exporting") : t("export")}
					</Button>
				}
			/>

			{retentionNote ? (
				<p
					className="text-muted-foreground text-sm"
					data-testid="audit-log-retention-note"
				>
					{retentionNote}
				</p>
			) : null}

			<Card className="overflow-hidden py-0">
				<CardContent className="space-y-4 p-6">
					<div className="grid gap-4 md:grid-cols-3 lg:grid-cols-5">
						<AuditSelectFilter
							label={t("category")}
							allLabel={t("allCategories")}
							value={filters.category}
							options={categoryOptions}
							onChange={set("category")}
						/>
						<AuditSelectFilter
							label={t("outcome")}
							allLabel={t("allOutcomes")}
							value={filters.outcome}
							options={outcomeOptions}
							onChange={set("outcome")}
						/>
						<AuditSelectFilter
							label={t("actor")}
							allLabel={t("allActors")}
							value={filters.actor}
							options={members.map((m) => ({ value: m.userId, label: m.name }))}
							onChange={set("actor")}
						/>
						<AuditDateFilter
							label={t("from")}
							value={filters.from}
							onChange={set("from")}
						/>
						<AuditDateFilter
							label={t("to")}
							value={filters.to}
							onChange={set("to")}
							errorId={rangeInvalid ? rangeErrorId : undefined}
						/>
					</div>
					{rangeInvalid ? <AuditDateRangeError id={rangeErrorId} /> : null}
					{hasFilters ? (
						<Button
							variant="ghost"
							size="sm"
							onClick={() => {
								pager.reset();
								setFilters(NO_FILTERS);
							}}
						>
							{t("clear")}
						</Button>
					) : null}

					{list.isError ? (
						<p role="alert" className="text-destructive text-sm">
							{t("loadError")}
						</p>
					) : !data ? (
						<p className="text-muted-foreground text-sm">{t("loading")}</p>
					) : data.items.length === 0 ? (
						<div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
							<ScrollText className="size-6 text-muted-foreground" />
							<p className="text-muted-foreground text-sm">{t("empty")}</p>
						</div>
					) : (
						<div className="-mx-6 overflow-x-auto border-t">
							<table className="w-full text-sm" data-testid="audit-log-table">
								<caption className="sr-only">{title}</caption>
								<thead className="bg-muted/50">
									<tr>
										<th scope="col" className={th}>
											{t("time")}
										</th>
										<th scope="col" className={th}>
											{t("event")}
										</th>
										<th scope="col" className={th}>
											{t("actor")}
										</th>
										{showIp ? (
											<th scope="col" className={th}>
												{t("ip")}
											</th>
										) : null}
									</tr>
								</thead>
								<tbody className="divide-y">
									{data.items.map((row) => (
										<tr key={row.id}>
											<td
												className="whitespace-nowrap px-4 py-3 text-muted-foreground text-xs"
												data-volatile
											>
												{format.dateTime(row.createdAt, {
													dateStyle: "medium",
													timeStyle: "short",
												})}
											</td>
											<td className="px-4 py-3">
												<AuditEntry row={row} />
											</td>
											<td className="px-4 py-3 text-xs">
												<AuditActor row={row} />
											</td>
											{showIp ? (
												<td
													className="whitespace-nowrap px-4 py-3 text-muted-foreground text-xs"
													data-volatile
												>
													{row.ip ?? tCommon("notAvailable")}
												</td>
											) : null}
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
					<AuditPager pager={pager} nextCursor={data?.nextCursor} />
				</CardContent>
			</Card>
		</div>
	);
}
