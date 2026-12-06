"use client";

import { createLogger } from "@fuutu/logs";
import {
	Badge,
	Button,
	Card,
	CardContent,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Input,
	Label,
	Progress,
} from "@fuutu/ui";
import { ORPCError } from "@orpc/client";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { orpc } from "@/utils/orpc";

const log = createLogger({ scope: "member-usage-section" });

type MemberUsage = Awaited<ReturnType<typeof orpc.credits.members.call>>;
type Member = MemberUsage["members"][number];
type EditMode = "cap" | "included";

interface MemberUsageSectionProps {
	organizationId?: string;
	/** Meters with a counted (not unlimited) balance. */
	meterKeys: string[];
}

/**
 * Credit usage per member of each org meter for the current period. Org
 * admins see every member and can cap a member or give more of a
 * per-member meter; members see their own row. Hidden when the app
 * turns member usage off (the API answers NOT_FOUND).
 */
export function MemberUsageSection({
	organizationId,
	meterKeys,
}: MemberUsageSectionProps) {
	const t = useTranslations("credits");
	const [usage, setUsage] = useState<MemberUsage[]>([]);
	// A stable key: the parent passes a new array on every render.
	const meterList = meterKeys.join(",");

	const load = useCallback(async () => {
		if (!organizationId || meterList === "") return;
		const results = await Promise.all(
			meterList.split(",").map((meterKey) =>
				orpc.credits.members
					.call({ organizationId, meterKey })
					.catch((err: unknown) => {
						log.warn("member usage fetch failed", { err, meterKey });
						return null;
					}),
			),
		);
		setUsage(results.filter((r): r is MemberUsage => r !== null));
	}, [organizationId, meterList]);

	useEffect(() => {
		void load();
	}, [load]);

	if (!organizationId || usage.length === 0) return null;

	return (
		<Card className="py-0">
			<CardContent className="space-y-6 p-6 md:p-8">
				<div className="space-y-1">
					<h2 className="font-bold font-heading text-lg tracking-heading">
						{t("members.title")}
					</h2>
					<p className="text-muted-foreground text-sm">
						{t("members.description")}
					</p>
				</div>
				{usage.map((meter) => (
					<MeterMembers
						key={meter.meterKey}
						organizationId={organizationId}
						meter={meter}
						onChanged={load}
					/>
				))}
			</CardContent>
		</Card>
	);
}

function MeterMembers({
	organizationId,
	meter,
	onChanged,
}: {
	organizationId: string;
	meter: MemberUsage;
	onChanged: () => Promise<void>;
}) {
	const t = useTranslations("credits");
	const format = useFormatter();
	const locale = useLocale();
	const [editing, setEditing] = useState<{
		member: Member;
		mode: EditMode;
	} | null>(null);
	const perMember = meter.allocation === "perMember";
	const meterLabel = t.has(`meters.${meter.meterKey}`)
		? t(`meters.${meter.meterKey}`)
		: meter.meterKey;

	return (
		<div className="space-y-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<p className="font-medium">{meterLabel}</p>
				<div className="flex flex-wrap items-center gap-2">
					<Badge variant="secondary">
						{perMember
							? t(`members.mode.perMember.${meter.beyondIncluded}`)
							: t("members.mode.pool")}
					</Badge>
					{meter.periodEnd && (
						<span className="text-muted-foreground text-xs" data-volatile>
							{t("members.resets", {
								date: new Date(meter.periodEnd).toLocaleDateString(locale),
							})}
						</span>
					)}
				</div>
			</div>
			<div className="space-y-2">
				{meter.members.map((member) => {
					const limit = member.cap ?? member.included;
					return (
						<div
							key={member.userId}
							className="space-y-2 rounded-xl bg-muted/60 p-3"
						>
							<div className="flex flex-wrap items-center justify-between gap-2">
								<p className="min-w-0 truncate font-medium text-sm">
									{member.email}
								</p>
								<div className="flex flex-wrap items-center gap-2 text-sm">
									<span>
										{limit === null
											? t("members.used", {
													used: format.number(member.consumed),
												})
											: t("of", {
													used: format.number(member.consumed),
													total: format.number(limit),
												})}
									</span>
									{member.cap !== null && (
										<Badge variant="outline">
											{t("members.capBadge", {
												cap: format.number(member.cap),
											})}
										</Badge>
									)}
								</div>
							</div>
							{limit !== null && limit > 0 && (
								<Progress
									value={Math.min(100, (member.consumed / limit) * 100)}
									className="h-2"
									indicatorClassName="bg-area-ai-foreground"
								/>
							)}
							{meter.canManage && member.editable && (
								<div className="flex flex-wrap gap-2">
									{meter.memberCaps && (
										<Button
											size="sm"
											variant="outline"
											onClick={() => setEditing({ member, mode: "cap" })}
										>
											{t("members.setCap")}
										</Button>
									)}
									{perMember && (
										<Button
											size="sm"
											variant="outline"
											onClick={() => setEditing({ member, mode: "included" })}
										>
											{t("members.giveMore")}
										</Button>
									)}
								</div>
							)}
						</div>
					);
				})}
			</div>
			{editing && (
				<EditAllowanceDialog
					organizationId={organizationId}
					meterKey={meter.meterKey}
					member={editing.member}
					mode={editing.mode}
					maxIncluded={meter.pool?.granted ?? null}
					onClose={() => setEditing(null)}
					onSaved={async () => {
						setEditing(null);
						await onChanged();
					}}
				/>
			)}
		</div>
	);
}

/** `max` of the API's refusal of a share above the org's grant, else null. */
function shareAboveGrantMax(err: unknown): number | null {
	if (!(err instanceof ORPCError)) return null;
	const data = err.data as { reason?: unknown; max?: unknown } | undefined;
	return data?.reason === "share_above_grant" && typeof data.max === "number"
		? data.max
		: null;
}

function EditAllowanceDialog({
	organizationId,
	meterKey,
	member,
	mode,
	maxIncluded,
	onClose,
	onSaved,
}: {
	organizationId: string;
	meterKey: string;
	member: Member;
	mode: EditMode;
	/** The org's grant this period — the most a member's share may be. */
	maxIncluded: number | null;
	onClose: () => void;
	onSaved: () => Promise<void>;
}) {
	const t = useTranslations("credits");
	const initial =
		mode === "cap" ? (member.cap ?? "") : (member.included ?? member.consumed);
	const [value, setValue] = useState(String(initial));
	const [saving, setSaving] = useState(false);
	const parsed = value.trim() === "" ? null : Number(value);
	const notWhole = parsed !== null && (!Number.isInteger(parsed) || parsed < 0);
	const tooLow =
		mode === "included" && parsed !== null && parsed < (member.included ?? 0);
	// The server refuses a share above the org's grant this period.
	const tooHigh =
		mode === "included" &&
		parsed !== null &&
		maxIncluded !== null &&
		parsed > maxIncluded;
	const invalid = notWhole || tooLow || tooHigh;
	const blocked = invalid || (mode === "included" && parsed === null);

	const save = async () => {
		setSaving(true);
		try {
			await orpc.credits.updateMember.call({
				organizationId,
				userId: member.userId,
				meterKey,
				...(mode === "cap" ? { cap: parsed } : { included: parsed ?? 0 }),
			});
			toast.success(t("members.saved"));
			await onSaved();
		} catch (err) {
			log.warn("member allowance update failed", { err });
			const max = shareAboveGrantMax(err);
			toast.error(
				max === null
					? t("members.saveError")
					: t("members.shareTooHigh", { max }),
			);
		} finally {
			setSaving(false);
		}
	};

	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>
						{mode === "cap" ? t("members.setCap") : t("members.giveMore")}
					</DialogTitle>
					<DialogDescription>
						{mode === "cap"
							? t("members.capHelp", { email: member.email })
							: t("members.giveMoreHelp", { email: member.email })}
					</DialogDescription>
				</DialogHeader>
				<div className="space-y-2">
					<Label htmlFor="member-allowance">
						{mode === "cap" ? t("members.capLabel") : t("members.shareLabel")}
					</Label>
					<Input
						id="member-allowance"
						type="number"
						inputMode="numeric"
						min={0}
						max={
							mode === "included" && maxIncluded !== null
								? maxIncluded
								: undefined
						}
						value={value}
						aria-invalid={invalid}
						onChange={(e) => setValue(e.target.value)}
					/>
					{invalid && (
						<p className="text-destructive text-sm">
							{notWhole
								? t("members.invalidAmount")
								: tooHigh && maxIncluded !== null
									? t("members.shareTooHigh", { max: maxIncluded })
									: t("members.shareTooLow")}
						</p>
					)}
				</div>
				<DialogFooter>
					<Button variant="outline" onClick={onClose}>
						{t("members.cancel")}
					</Button>
					<Button onClick={save} disabled={blocked || saving}>
						{t("members.save")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
