"use client";

import {
	Input,
	Label,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@fuutu/ui";
import { isDayBefore } from "@fuutu/utils/day-input";
import { useTranslations } from "next-intl";
import { useId } from "react";

const ALL = "all";

/** A labelled select with an "all" entry; `""` means no filter. */
export function AuditSelectFilter({
	label,
	allLabel,
	value,
	options,
	onChange,
}: {
	label: string;
	allLabel: string;
	value: string;
	options: readonly { value: string; label: string }[];
	onChange: (value: string) => void;
}) {
	const id = useId();
	return (
		<div className="space-y-2">
			<Label htmlFor={id}>{label}</Label>
			<Select
				value={value || ALL}
				onValueChange={(next) => onChange(next === ALL ? "" : next)}
			>
				<SelectTrigger id={id} className="w-full">
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					<SelectItem value={ALL}>{allLabel}</SelectItem>
					{options.map((option) => (
						<SelectItem key={option.value} value={option.value}>
							{option.label}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		</div>
	);
}

export function AuditDateFilter({
	label,
	value,
	onChange,
	errorId,
}: {
	label: string;
	value: string;
	onChange: (value: string) => void;
	/** The id of the message saying why the value is invalid; marks the field invalid. */
	errorId?: string;
}) {
	const id = useId();
	return (
		<div className="space-y-2">
			<Label htmlFor={id}>{label}</Label>
			<Input
				id={id}
				type="date"
				value={value}
				onChange={(event) => onChange(event.target.value)}
				aria-invalid={errorId ? true : undefined}
				aria-describedby={errorId}
			/>
		</div>
	);
}

/** A From day after the To day: no entry can match the filter. */
export function isDateRangeInvalid(from: string, to: string): boolean {
	return isDayBefore(to, from);
}

/** Says that the From day is after the To day (`isDateRangeInvalid`). */
export function AuditDateRangeError({ id }: { id: string }) {
	const t = useTranslations("audit.view");
	return (
		<p id={id} role="alert" className="text-destructive text-sm">
			{t("dateRangeInvalid")}
		</p>
	);
}

/** `YYYY-MM-DD` → the start (or end) of that local day; undefined otherwise. */
export function parseDay(value: string, endOfDay: boolean): Date | undefined {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
	const date = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00"}`);
	return Number.isNaN(date.getTime()) ? undefined : date;
}

/** Category options for a filter, labelled from `audit.categories`. */
export function useCategoryOptions(categories: readonly string[]) {
	const t = useTranslations("audit.categories");
	return categories.map((value) => ({ value, label: t(value) }));
}

/** Outcome options, labelled from `audit.outcomes`. */
export function useOutcomeOptions() {
	const t = useTranslations("audit.outcomes");
	return (["success", "failure", "denied"] as const).map((value) => ({
		value,
		label: t(value),
	}));
}
