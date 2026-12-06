"use client";

import { AUDIT_CATEGORIES } from "@fuutu/logs";
import { Button, Card, CardContent, Input, Label } from "@fuutu/ui";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { AuditEntry } from "@/modules/app/audit-log/components/audit-entry";
import { AuditActor } from "@/modules/app/audit-log/components/audit-event";
import {
	AuditDateRangeError,
	AuditSelectFilter,
	isDateRangeInvalid,
	parseDay,
	useCategoryOptions,
	useOutcomeOptions,
} from "@/modules/app/audit-log/components/audit-log-filters";
import {
	AuditPager,
	useAuditCursor,
} from "@/modules/app/audit-log/components/audit-pager";
import { downloadCsv } from "@/modules/app/audit-log/download-csv";
import { AdminTableRowsSkeleton } from "@/modules/app/components/route-skeletons";
import { orpc } from "@/utils/orpc";
import {
	auditReason,
	auditTargetOrganizationId,
	auditTargetUserId,
} from "./admin-audit-utils";
import { useDebouncedCommit } from "./use-debounced-commit";

const FILTER_KEYS = [
	"category",
	"outcome",
	"scope",
	"action",
	"actor",
	"targetUser",
	"targetOrg",
	"from",
	"to",
] as const;
type FilterKey = (typeof FILTER_KEYS)[number];

const PAGE_SIZE = 50;
const SHORT_ID_LENGTH = 8;

const th =
	"whitespace-nowrap px-4 py-3 text-left font-semibold text-muted-foreground text-xs";

type Category = (typeof AUDIT_CATEGORIES)[number];
type Outcome = "success" | "failure" | "denied";
type Scope = "system" | "org" | "user";
const SCOPES: readonly Scope[] = ["system", "org", "user"];

const oneOf = <T extends string>(value: string, allowed: readonly T[]) =>
	(allowed as readonly string[]).includes(value) ? (value as T) : undefined;

function FilterField({
	label,
	value,
	placeholder,
	type = "text",
	debounce = true,
	onCommit,
	errorId,
}: {
	label: string;
	value: string;
	placeholder?: string;
	type?: "text" | "date";
	debounce?: boolean;
	onCommit: (value: string) => void;
	/** The id of the message saying why the value is invalid; marks the field invalid. */
	errorId?: string;
}) {
	const id = useId();
	const [draft, setDraft] = useState(value);
	// Follow the URL when it changes elsewhere (clear filters, back button).
	useEffect(() => setDraft(value), [value]);
	useDebouncedCommit(draft, value, onCommit, debounce);

	return (
		<div className="space-y-2">
			<Label htmlFor={id}>{label}</Label>
			<Input
				id={id}
				type={type}
				value={draft}
				placeholder={placeholder}
				autoComplete="off"
				aria-invalid={errorId ? true : undefined}
				aria-describedby={errorId}
				onChange={(e) => {
					setDraft(e.target.value);
					if (!debounce) onCommit(e.target.value);
				}}
			/>
		</div>
	);
}

export function AuditLogsTable() {
	const t = useTranslations("admin.auditLogs");
	const tView = useTranslations("audit.view");
	const tCommon = useTranslations("common");
	const pager = useAuditCursor();
	const categoryOptions = useCategoryOptions(AUDIT_CATEGORIES);
	const outcomeOptions = useOutcomeOptions();
	const scopeOptions = SCOPES.map((value) => ({
		value,
		label: tView(`scopes.${value}`),
	}));
	const format = useFormatter();
	const router = useRouter();
	const pathname = usePathname();
	const params = useSearchParams();

	const filters = Object.fromEntries(
		FILTER_KEYS.map((key) => [key, params.get(key) ?? ""]),
	) as Record<FilterKey, string>;
	const hasFilters = FILTER_KEYS.some((key) => filters[key] !== "");
	const rangeErrorId = useId();
	const rangeInvalid = isDateRangeInvalid(filters.from, filters.to);

	function update(patch: Record<string, string | undefined>) {
		// New filters start from the newest entry again.
		pager.reset();
		const next = new URLSearchParams(params.toString());
		for (const [key, value] of Object.entries(patch)) {
			if (value === undefined || value === "") next.delete(key);
			else next.set(key, value);
		}
		const qs = next.toString();
		router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
	}

	const setFilter = (key: FilterKey) => (value: string) =>
		update({ [key]: value || undefined });

	const category = oneOf(filters.category, AUDIT_CATEGORIES);
	const scope = oneOf(filters.scope, SCOPES);
	const feedFilters = {
		categories: category ? [category as Category] : undefined,
		outcome: oneOf<Outcome>(filters.outcome, ["success", "failure", "denied"]),
		scopes: scope ? [scope] : undefined,
		actionPrefix: filters.action || undefined,
		actorUserId: filters.actor || undefined,
		targetUserId: filters.targetUser || undefined,
		targetOrganizationId: filters.targetOrg || undefined,
		from: parseDay(filters.from, false),
		to: parseDay(filters.to, true),
	};

	const query = useQuery({
		...orpc.admin.auditLogs.feed.queryOptions({
			input: { ...feedFilters, cursor: pager.cursor, take: PAGE_SIZE },
		}),
		placeholderData: keepPreviousData,
	});

	const exportLog = useMutation({
		...orpc.admin.auditLogs.export.mutationOptions(),
		onSuccess: (result) => {
			downloadCsv(
				result.csv,
				`audit-log-${new Date().toISOString().slice(0, 10)}.csv`,
			);
			if (result.truncated) {
				toast.warning(tView("exportTruncated", { rows: result.rows }));
			} else {
				toast.success(tView("exported", { rows: result.rows }));
			}
		},
		onError: () => toast.error(tView("exportFailed")),
	});

	const data = query.data;

	return (
		<Card className="overflow-hidden py-0">
			<CardContent className="space-y-4 p-6">
				<div className="flex justify-end">
					<Button
						variant="outline"
						size="sm"
						disabled={exportLog.isPending}
						onClick={() => exportLog.mutate(feedFilters)}
						data-testid="audit-log-export"
					>
						<Download />
						{exportLog.isPending ? tView("exporting") : tView("export")}
					</Button>
				</div>
				<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
					<AuditSelectFilter
						label={tView("category")}
						allLabel={tView("allCategories")}
						value={filters.category}
						options={categoryOptions}
						onChange={setFilter("category")}
					/>
					<AuditSelectFilter
						label={tView("outcome")}
						allLabel={tView("allOutcomes")}
						value={filters.outcome}
						options={outcomeOptions}
						onChange={setFilter("outcome")}
					/>
					<AuditSelectFilter
						label={tView("scope")}
						allLabel={tView("allScopes")}
						value={filters.scope}
						options={scopeOptions}
						onChange={setFilter("scope")}
					/>
					<FilterField
						label={t("filters.actionPrefix")}
						placeholder={t("filters.actionPrefixPlaceholder")}
						value={filters.action}
						onCommit={setFilter("action")}
					/>
					<FilterField
						label={t("filters.actor")}
						value={filters.actor}
						onCommit={setFilter("actor")}
					/>
					<FilterField
						label={t("filters.targetUser")}
						value={filters.targetUser}
						onCommit={setFilter("targetUser")}
					/>
					<FilterField
						label={t("filters.targetOrganization")}
						value={filters.targetOrg}
						onCommit={setFilter("targetOrg")}
					/>
					<FilterField
						label={t("filters.from")}
						type="date"
						debounce={false}
						value={filters.from}
						onCommit={setFilter("from")}
					/>
					<FilterField
						label={t("filters.to")}
						type="date"
						debounce={false}
						value={filters.to}
						onCommit={setFilter("to")}
						errorId={rangeInvalid ? rangeErrorId : undefined}
					/>
				</div>
				{rangeInvalid ? <AuditDateRangeError id={rangeErrorId} /> : null}
				{hasFilters ? (
					<Button
						variant="ghost"
						size="sm"
						onClick={() =>
							update({
								...Object.fromEntries(
									FILTER_KEYS.map((key) => [key, undefined]),
								),
							})
						}
					>
						{t("filters.clear")}
					</Button>
				) : null}

				{query.isError ? (
					<p role="alert" className="text-destructive text-sm">
						{t("loadError")}
					</p>
				) : !data ? (
					<AdminTableRowsSkeleton />
				) : data.items.length === 0 ? (
					<p className="motion-reveal text-muted-foreground text-sm">
						{t("empty")}
					</p>
				) : (
					<>
						<div className="motion-reveal -mx-6 overflow-x-auto border-t">
							<table className="w-full text-sm">
								<caption className="sr-only">{t("title")}</caption>
								<thead className="bg-muted/50">
									<tr>
										<th scope="col" className={th}>
											{t("col.time")}
										</th>
										<th scope="col" className={th}>
											{t("col.action")}
										</th>
										<th scope="col" className={th}>
											{t("col.user")}
										</th>
										<th scope="col" className={th}>
											{t("col.target")}
										</th>
										<th scope="col" className={th}>
											{t("col.ip")}
										</th>
									</tr>
								</thead>
								<tbody className="divide-y">
									{data.items.map((log) => {
										const reason = auditReason(log.details);
										const targetUserId = auditTargetUserId(log);
										const targetOrgId =
											auditTargetOrganizationId(log) ?? log.organizationId;
										return (
											<tr key={log.id}>
												<td
													className="whitespace-nowrap px-4 py-3 text-muted-foreground text-xs"
													data-volatile
												>
													{format.dateTime(log.createdAt, {
														dateStyle: "medium",
														timeStyle: "medium",
													})}
												</td>
												<td className="px-4 py-3">
													<AuditEntry row={log} />
													{reason ? (
														<span className="mt-1 block text-muted-foreground text-xs">
															{t("reason", { reason })}
														</span>
													) : null}
												</td>
												<td className="px-4 py-3 text-xs">
													{log.user ? (
														<Link
															href={`/admin/users/${log.user.id}`}
															className="block rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
														>
															<span className="block font-medium">
																{log.user.name ?? log.user.email}
															</span>
															{log.user.name ? (
																<span className="block text-muted-foreground">
																	{log.user.email}
																</span>
															) : null}
														</Link>
													) : (
														<AuditActor row={log} />
													)}
												</td>
												<td className="px-4 py-3 text-xs">
													{targetUserId || targetOrgId ? (
														<span className="grid gap-1">
															{targetUserId ? (
																<TargetLink
																	label={t("user")}
																	href={`/admin/users/${targetUserId}`}
																	id={targetUserId}
																/>
															) : null}
															{targetOrgId ? (
																<TargetLink
																	label={t("organization")}
																	href={`/admin/organizations/${targetOrgId}`}
																	id={targetOrgId}
																/>
															) : null}
														</span>
													) : (
														tCommon("notAvailable")
													)}
												</td>
												<td
													className="whitespace-nowrap px-4 py-3 text-muted-foreground text-xs"
													data-volatile
												>
													{log.ip ?? tCommon("notAvailable")}
												</td>
											</tr>
										);
									})}
								</tbody>
							</table>
						</div>
						<AuditPager pager={pager} nextCursor={data.nextCursor} />
					</>
				)}
			</CardContent>
		</Card>
	);
}

function TargetLink({
	label,
	href,
	id,
}: {
	label: string;
	href: string;
	id: string;
}) {
	return (
		<span className="flex items-baseline gap-2">
			<span className="text-muted-foreground">{label}</span>
			<Link
				href={href}
				title={id}
				className="rounded-sm font-mono underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
			>
				{id.slice(0, SHORT_ID_LENGTH)}
			</Link>
		</span>
	);
}
