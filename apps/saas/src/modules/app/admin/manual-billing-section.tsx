"use client";

import { paymentsConfig } from "@fuutu/payments/config";
import {
	Badge,
	Button,
	Card,
	CardContent,
	Input,
	Label,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
	Textarea,
} from "@fuutu/ui";
import { dayInputFromToday, isDayBefore } from "@fuutu/utils/day-input";
import { ORPCError } from "@orpc/client";
import { useQuery } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { client, orpc } from "@/utils/orpc";
import { useAdminAction } from "./admin-action";
import {
	ActionDialog,
	isReasonValid,
	ReasonField,
} from "./user-detail/action-dialog";

/** The user or organization the section manages. */
export type ManualBillingOwner =
	| { userId: string; organizationId?: undefined }
	| { organizationId: string; userId?: undefined };

type ManualPlanItem = Awaited<
	ReturnType<typeof client.admin.billing.manualPlans.list>
>["items"][number];
type CreditGrantList = Awaited<
	ReturnType<typeof client.admin.billing.creditGrants.list>
>;
type CreditGrantItem = CreditGrantList["items"][number];
type GrantCategory = CreditGrantList["categories"][number];

const MAX_NOTE_LENGTH = 500;
const th =
	"whitespace-nowrap px-4 py-3 text-left font-semibold text-muted-foreground text-xs";

/** `yyyy-mm-dd` of an input → the end of that day, local time. */
function endOfDay(day: string): Date {
	return new Date(`${day}T23:59:59`);
}

/** An ISO date → the `yyyy-mm-dd` a date field (`Input type="date"`) shows. */
function toDayInput(iso: string | null): string {
	if (!iso) return "";
	const date = new Date(iso);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** NOT_FOUND = the `manualBilling` module is off: the section stays hidden. */
function isModuleOff(error: unknown): boolean {
	return error instanceof ORPCError && error.code === "NOT_FOUND";
}

function usePlanName() {
	const tPlans = useTranslations("payments.plans");
	return (planId: string) =>
		tPlans.has(`${planId}.name`) ? tPlans(`${planId}.name`) : planId;
}

function useMeterName() {
	const tCredits = useTranslations("credits");
	return (meterKey: string) =>
		tCredits.has(`meters.${meterKey}`)
			? tCredits(`meters.${meterKey}`)
			: meterKey;
}

/**
 * Manual billing in the admin detail pages: the plan support assigned by
 * hand and the credits it granted. Renders nothing (and asks nothing)
 * while `paymentsConfig.manualBilling` is off.
 */
export function ManualBillingSection({ owner }: { owner: ManualBillingOwner }) {
	// Off by default: no request at all, the section is simply not there.
	const enabled = paymentsConfig.manualBilling.enabled;
	const plans = useQuery({
		...orpc.admin.billing.manualPlans.list.queryOptions({ input: owner }),
		enabled,
		retry: false,
	});
	const grants = useQuery({
		...orpc.admin.billing.creditGrants.list.queryOptions({ input: owner }),
		enabled,
		retry: false,
	});
	if (!enabled) return null;
	if (isModuleOff(plans.error) || isModuleOff(grants.error)) return null;
	if (!plans.data || !grants.data) return null;
	return (
		<div className="space-y-6">
			<ManualPlanCard
				owner={owner}
				items={plans.data.items}
				assignablePlans={plans.data.assignablePlans}
			/>
			<CreditGrantsCard
				owner={owner}
				items={grants.data.items}
				meterKeys={grants.data.meterKeys}
				categories={grants.data.categories}
			/>
		</div>
	);
}

type PlanDialogState =
	| { kind: "assign" }
	| { kind: "change"; plan: ManualPlanItem }
	| { kind: "end"; plan: ManualPlanItem }
	| null;

function ManualPlanCard({
	owner,
	items,
	assignablePlans,
}: {
	owner: ManualBillingOwner;
	items: ManualPlanItem[];
	assignablePlans: string[];
}) {
	const t = useTranslations("admin.manualBilling.plan");
	const format = useFormatter();
	const planName = usePlanName();
	const [dialog, setDialog] = useState<PlanDialogState>(null);
	const active = items.find((item) => item.active);

	return (
		<Card className="overflow-hidden py-0">
			<CardContent className="space-y-4 p-6">
				<div className="flex flex-wrap items-start justify-between gap-2">
					<div className="space-y-1">
						<h3 className="font-semibold text-sm">{t("title")}</h3>
						<p className="text-muted-foreground text-xs">{t("hint")}</p>
					</div>
					{active ? (
						<div className="flex flex-wrap gap-2">
							<Button
								size="sm"
								variant="outline"
								onClick={() => setDialog({ kind: "change", plan: active })}
							>
								{t("change")}
							</Button>
							<Button
								size="sm"
								variant="outline"
								onClick={() => setDialog({ kind: "end", plan: active })}
							>
								{t("end")}
							</Button>
						</div>
					) : (
						<Button size="sm" onClick={() => setDialog({ kind: "assign" })}>
							{t("assign")}
						</Button>
					)}
				</div>
				{active ? (
					<dl className="grid gap-3 text-sm sm:grid-cols-2">
						<div className="space-y-1">
							<dt className="text-muted-foreground text-xs">{t("plan")}</dt>
							<dd className="flex flex-wrap items-center gap-2 font-medium">
								{active.planId ? planName(active.planId) : t("noNote")}
								<Badge variant="outline">{t("manualBadge")}</Badge>
							</dd>
						</div>
						<div className="space-y-1">
							<dt className="text-muted-foreground text-xs">{t("endsAt")}</dt>
							<dd data-volatile>
								{active.endsAt
									? format.dateTime(new Date(active.endsAt), {
											dateStyle: "medium",
										})
									: t("unlimited")}
							</dd>
						</div>
						<div className="space-y-1 sm:col-span-2">
							<dt className="text-muted-foreground text-xs">
								{t("customerNote")}
							</dt>
							<dd className="break-words">
								{active.customerNote || t("noNote")}
							</dd>
						</div>
						<div className="space-y-1 sm:col-span-2">
							<dt className="text-muted-foreground text-xs">{t("reason")}</dt>
							<dd className="break-words text-muted-foreground">
								{active.lastReason ?? active.reason ?? t("noNote")}
							</dd>
						</div>
					</dl>
				) : (
					<p className="text-muted-foreground text-sm">{t("none")}</p>
				)}
			</CardContent>
			{dialog?.kind === "assign" ? (
				<PlanDialog
					owner={owner}
					assignablePlans={assignablePlans}
					onClose={() => setDialog(null)}
				/>
			) : null}
			{dialog?.kind === "change" ? (
				<PlanDialog
					owner={owner}
					plan={dialog.plan}
					assignablePlans={assignablePlans}
					onClose={() => setDialog(null)}
				/>
			) : null}
			{dialog?.kind === "end" ? (
				<EndPlanDialog plan={dialog.plan} onClose={() => setDialog(null)} />
			) : null}
		</Card>
	);
}

function NoteField({
	value,
	onChange,
}: {
	value: string;
	onChange: (value: string) => void;
}) {
	const t = useTranslations("admin.manualBilling");
	const id = useId();
	return (
		<div className="space-y-2">
			<Label htmlFor={id}>{t("customerNote")}</Label>
			<Textarea
				id={id}
				value={value}
				onChange={(e) => onChange(e.target.value)}
				maxLength={MAX_NOTE_LENGTH}
				rows={2}
				placeholder={t("customerNotePlaceholder")}
			/>
			<p className="text-muted-foreground text-xs">{t("customerNoteHint")}</p>
		</div>
	);
}

/** Assign a plan (no `plan`) or change the active one. */
function PlanDialog({
	owner,
	plan,
	assignablePlans,
	onClose,
}: {
	owner: ManualBillingOwner;
	plan?: ManualPlanItem;
	assignablePlans: string[];
	onClose: () => void;
}) {
	const t = useTranslations("admin.manualBilling.plan");
	const planName = usePlanName();
	const [planId, setPlanId] = useState(
		plan?.planId ?? assignablePlans[0] ?? "",
	);
	const [term, setTerm] = useState<"unlimited" | "until">(
		plan && plan.endsAt === null ? "unlimited" : "until",
	);
	const [until, setUntil] = useState(toDayInput(plan?.endsAt ?? null));
	const [note, setNote] = useState(plan?.customerNote ?? "");
	const [reason, setReason] = useState("");
	const planFieldId = useId();
	const termId = useId();
	const untilId = useId();
	const untilErrorId = useId();

	const endsAt = term === "unlimited" ? null : until ? endOfDay(until) : null;
	// A typed earlier day gets a message — `min` alone blocks the submit
	// without a word.
	const today = dayInputFromToday(0);
	const untilPast = term === "until" && isDayBefore(until, today);
	const termValid = term === "unlimited" || (until !== "" && !untilPast);
	const endChanged =
		!plan ||
		(endsAt === null
			? plan.endsAt !== null
			: plan.endsAt === null ||
				new Date(plan.endsAt).getTime() !== endsAt.getTime());
	const noteChanged = note.trim() !== (plan?.customerNote ?? "");
	const changed = !plan || planId !== plan.planId || endChanged || noteChanged;

	const action = useAdminAction({
		mutationFn: () =>
			plan
				? client.admin.billing.manualPlans.update({
						purchaseId: plan.purchaseId,
						reason: reason.trim(),
						...(planId !== plan.planId ? { planId } : {}),
						...(endChanged ? { endsAt } : {}),
						...(noteChanged ? { customerNote: note.trim() || null } : {}),
					})
				: client.admin.billing.manualPlans.assign({
						...owner,
						planId,
						endsAt,
						reason: reason.trim(),
						...(note.trim() ? { customerNote: note.trim() } : {}),
					}),
		successKey: plan
			? "manualBilling.toast.planChanged"
			: "manualBilling.toast.planAssigned",
		onSuccess: onClose,
	});

	return (
		<ActionDialog
			title={plan ? t("changeTitle") : t("assignTitle")}
			description={plan ? t("changeDescription") : t("assignDescription")}
			confirmLabel={plan ? t("changeConfirm") : t("assignConfirm")}
			busy={action.isPending}
			canSubmit={planId !== "" && termValid && changed && isReasonValid(reason)}
			onConfirm={() => action.mutate(undefined)}
			onClose={onClose}
		>
			<div className="space-y-2">
				<Label htmlFor={planFieldId}>{t("plan")}</Label>
				<Select value={planId} onValueChange={setPlanId}>
					<SelectTrigger id={planFieldId} className="w-full">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{assignablePlans.map((id) => (
							<SelectItem key={id} value={id}>
								{planName(id)}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</div>
			<div className="space-y-2">
				<Label htmlFor={termId}>{t("term")}</Label>
				<Select
					value={term}
					onValueChange={(value) => setTerm(value as "unlimited" | "until")}
				>
					<SelectTrigger id={termId} className="w-full">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="until">{t("termUntil")}</SelectItem>
						<SelectItem value="unlimited">{t("termUnlimited")}</SelectItem>
					</SelectContent>
				</Select>
			</div>
			{term === "until" ? (
				<div className="space-y-2">
					<Label htmlFor={untilId}>{t("endsAt")}</Label>
					<Input
						id={untilId}
						type="date"
						min={today}
						value={until}
						onChange={(e) => setUntil(e.target.value)}
						required
						aria-invalid={untilPast || undefined}
						aria-describedby={untilPast ? untilErrorId : undefined}
					/>
					{untilPast ? (
						<p id={untilErrorId} className="text-destructive text-sm">
							{t("endsAtPast")}
						</p>
					) : null}
					<p className="text-muted-foreground text-xs">
						{t("endsAtHint", {
							days: paymentsConfig.manualBilling.reminderDays,
						})}
					</p>
				</div>
			) : null}
			<NoteField value={note} onChange={setNote} />
			<ReasonField value={reason} onChange={setReason} />
		</ActionDialog>
	);
}

function EndPlanDialog({
	plan,
	onClose,
}: {
	plan: ManualPlanItem;
	onClose: () => void;
}) {
	const t = useTranslations("admin.manualBilling.plan");
	const [reason, setReason] = useState("");
	const action = useAdminAction({
		mutationFn: () =>
			client.admin.billing.manualPlans.remove({
				purchaseId: plan.purchaseId,
				reason: reason.trim(),
			}),
		successKey: "manualBilling.toast.planRemoved",
		onSuccess: onClose,
	});
	return (
		<ActionDialog
			title={t("endTitle")}
			description={t("endDescription")}
			confirmLabel={t("endConfirm")}
			destructive
			busy={action.isPending}
			canSubmit={isReasonValid(reason)}
			onConfirm={() => action.mutate(undefined)}
			onClose={onClose}
		>
			<ReasonField value={reason} onChange={setReason} />
		</ActionDialog>
	);
}

type GrantDialogState =
	| { kind: "grant" }
	| { kind: "revoke"; grant: CreditGrantItem }
	| null;

function CreditGrantsCard({
	owner,
	items,
	meterKeys,
	categories,
}: {
	owner: ManualBillingOwner;
	items: CreditGrantItem[];
	meterKeys: string[];
	categories: GrantCategory[];
}) {
	const t = useTranslations("admin.manualBilling.credits");
	const format = useFormatter();
	const meterName = useMeterName();
	const [dialog, setDialog] = useState<GrantDialogState>(null);

	return (
		<Card className="overflow-hidden py-0">
			<CardContent className="space-y-4 p-6">
				<div className="flex flex-wrap items-start justify-between gap-2">
					<div className="space-y-1">
						<h3 className="font-semibold text-sm">{t("title")}</h3>
						<p className="text-muted-foreground text-xs">{t("hint")}</p>
					</div>
					<Button
						size="sm"
						variant="outline"
						disabled={meterKeys.length === 0}
						onClick={() => setDialog({ kind: "grant" })}
					>
						{t("grant")}
					</Button>
				</div>
				{items.length === 0 ? (
					<p className="text-muted-foreground text-sm">{t("none")}</p>
				) : (
					<div className="relative -mx-6 -mb-6 overflow-x-auto border-t">
						<table className="w-full text-sm">
							<thead className="bg-muted/50">
								<tr>
									<th scope="col" className={th}>
										{t("meter")}
									</th>
									<th scope="col" className={th}>
										{t("remaining")}
									</th>
									<th scope="col" className={th}>
										{t("category")}
									</th>
									<th scope="col" className={th}>
										{t("expires")}
									</th>
									<th scope="col" className={th}>
										{t("status")}
									</th>
									<th scope="col" className={th}>
										<span className="sr-only">{t("actions")}</span>
									</th>
								</tr>
							</thead>
							<tbody className="divide-y">
								{items.map((grant) => (
									<tr key={grant.packageId}>
										<td className="px-4 py-3 text-xs">
											{meterName(grant.meterKey)}
										</td>
										<td className="whitespace-nowrap px-4 py-3 text-xs">
											{t("remainingValue", {
												remaining: format.number(grant.remaining),
												amount: format.number(grant.amount),
											})}
										</td>
										<td className="px-4 py-3 text-xs">
											{grant.category
												? t(`categoryValue.${grant.category}`)
												: t("noValue")}
										</td>
										<td
											className="whitespace-nowrap px-4 py-3 text-muted-foreground text-xs"
											data-volatile
										>
											{grant.expiresAt && !grant.revokedAt
												? format.dateTime(new Date(grant.expiresAt), {
														dateStyle: "medium",
													})
												: t("noValue")}
										</td>
										<td className="px-4 py-3">
											<Badge variant="outline">
												{grant.revokedAt
													? t("statusRevoked")
													: grant.active
														? t("statusActive")
														: t("statusUsed")}
											</Badge>
										</td>
										<td className="px-4 py-3 text-right">
											{grant.active ? (
												<Button
													size="sm"
													variant="ghost"
													onClick={() => setDialog({ kind: "revoke", grant })}
												>
													{t("revoke")}
												</Button>
											) : null}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</CardContent>
			{dialog?.kind === "grant" ? (
				<GrantDialog
					owner={owner}
					meterKeys={meterKeys}
					categories={categories}
					onClose={() => setDialog(null)}
				/>
			) : null}
			{dialog?.kind === "revoke" ? (
				<RevokeDialog grant={dialog.grant} onClose={() => setDialog(null)} />
			) : null}
		</Card>
	);
}

type Validity = "untilUsed" | "untilDate" | "untilPeriodEnd";

function GrantDialog({
	owner,
	meterKeys,
	categories,
	onClose,
}: {
	owner: ManualBillingOwner;
	meterKeys: string[];
	categories: GrantCategory[];
	onClose: () => void;
}) {
	const t = useTranslations("admin.manualBilling.credits");
	const meterName = useMeterName();
	const [meterKey, setMeterKey] = useState(meterKeys[0] ?? "");
	const [amount, setAmount] = useState("");
	const [validity, setValidity] = useState<Validity>("untilUsed");
	const [until, setUntil] = useState("");
	const [category, setCategory] = useState<GrantCategory>(
		categories[0] ?? "support",
	);
	const [note, setNote] = useState("");
	const [reason, setReason] = useState("");
	const meterId = useId();
	const amountId = useId();
	const validityId = useId();
	const untilId = useId();
	const untilErrorId = useId();
	const categoryId = useId();

	const parsedAmount = Number(amount);
	const amountValid = Number.isInteger(parsedAmount) && parsedAmount > 0;
	const today = dayInputFromToday(0);
	const untilPast = validity === "untilDate" && isDayBefore(until, today);
	const validityValid =
		validity !== "untilDate" || (until !== "" && !untilPast);

	const action = useAdminAction({
		mutationFn: () =>
			client.admin.billing.creditGrants.grant({
				...owner,
				meterKey,
				amount: parsedAmount,
				validity:
					validity === "untilDate"
						? { kind: "untilDate", date: endOfDay(until) }
						: { kind: validity },
				category,
				reason: reason.trim(),
				...(note.trim() ? { customerNote: note.trim() } : {}),
			}),
		successKey: "manualBilling.toast.creditsGranted",
		onSuccess: onClose,
	});

	return (
		<ActionDialog
			title={t("grantTitle")}
			description={t("grantDescription")}
			confirmLabel={t("grantConfirm")}
			busy={action.isPending}
			canSubmit={
				meterKey !== "" && amountValid && validityValid && isReasonValid(reason)
			}
			onConfirm={() => action.mutate(undefined)}
			onClose={onClose}
		>
			<div className="grid gap-4 sm:grid-cols-2">
				<div className="space-y-2">
					<Label htmlFor={meterId}>{t("meter")}</Label>
					<Select value={meterKey} onValueChange={setMeterKey}>
						<SelectTrigger id={meterId} className="w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{meterKeys.map((key) => (
								<SelectItem key={key} value={key}>
									{meterName(key)}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				<div className="space-y-2">
					<Label htmlFor={amountId}>{t("amount")}</Label>
					<Input
						id={amountId}
						type="number"
						inputMode="numeric"
						min={1}
						step={1}
						value={amount}
						onChange={(e) => setAmount(e.target.value)}
						required
					/>
				</div>
			</div>
			<div className="space-y-2">
				<Label htmlFor={validityId}>{t("validity")}</Label>
				<Select
					value={validity}
					onValueChange={(value) => setValidity(value as Validity)}
				>
					<SelectTrigger id={validityId} className="w-full">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="untilUsed">{t("validityUntilUsed")}</SelectItem>
						<SelectItem value="untilDate">{t("validityUntilDate")}</SelectItem>
						<SelectItem value="untilPeriodEnd">
							{t("validityUntilPeriodEnd")}
						</SelectItem>
					</SelectContent>
				</Select>
			</div>
			{validity === "untilDate" ? (
				<div className="space-y-2">
					<Label htmlFor={untilId}>{t("expires")}</Label>
					<Input
						id={untilId}
						type="date"
						min={today}
						value={until}
						onChange={(e) => setUntil(e.target.value)}
						required
						aria-invalid={untilPast || undefined}
						aria-describedby={untilPast ? untilErrorId : undefined}
					/>
					{untilPast ? (
						<p id={untilErrorId} className="text-destructive text-sm">
							{t("expiresPast")}
						</p>
					) : null}
				</div>
			) : null}
			<div className="space-y-2">
				<Label htmlFor={categoryId}>{t("category")}</Label>
				<Select
					value={category}
					onValueChange={(value) => setCategory(value as GrantCategory)}
				>
					<SelectTrigger id={categoryId} className="w-full">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{categories.map((value) => (
							<SelectItem key={value} value={value}>
								{t(`categoryValue.${value}`)}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</div>
			<NoteField value={note} onChange={setNote} />
			<ReasonField value={reason} onChange={setReason} />
		</ActionDialog>
	);
}

function RevokeDialog({
	grant,
	onClose,
}: {
	grant: CreditGrantItem;
	onClose: () => void;
}) {
	const t = useTranslations("admin.manualBilling.credits");
	const format = useFormatter();
	const [reason, setReason] = useState("");
	const action = useAdminAction({
		mutationFn: () =>
			client.admin.billing.creditGrants.revoke({
				packageId: grant.packageId,
				reason: reason.trim(),
			}),
		successKey: "manualBilling.toast.creditsRevoked",
		onSuccess: onClose,
	});
	return (
		<ActionDialog
			title={t("revokeTitle")}
			description={t("revokeDescription", {
				remaining: format.number(grant.remaining),
			})}
			confirmLabel={t("revokeConfirm")}
			destructive
			busy={action.isPending}
			canSubmit={isReasonValid(reason)}
			onConfirm={() => action.mutate(undefined)}
			onClose={onClose}
		>
			<ReasonField value={reason} onChange={setReason} />
		</ActionDialog>
	);
}
