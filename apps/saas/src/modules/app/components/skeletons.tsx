import { Card, CardContent, Skeleton, SkeletonExit } from "@fuutu/ui";
import { cn } from "@fuutu/utils/cn";
import type { ReactNode } from "react";

/**
 * Loading skeletons in the geometry of the kit's real building blocks —
 * PageHeader, settings cards, bordered lists, tables — so the swap to the
 * content moves nothing. A route's `loading.tsx` and its client component's
 * pending branch render the same parts: one skeleton, one swap, no
 * "skeleton → Loading… → content" double jump. The content then arrives
 * with `motion-reveal` (DESIGN.md §Motion).
 */

const WIDTHS = {
	"2xl": "max-w-2xl",
	"4xl": "max-w-4xl",
	"6xl": "max-w-6xl",
	full: "",
} as const;

/**
 * A route's `loading.tsx` body: the page's width and vertical rhythm, and
 * `SkeletonExit`, so the skeleton fades out as the page arrives during a
 * navigation (reduced motion: instant).
 */
export function RouteSkeleton({
	width = "4xl",
	className,
	children,
}: {
	width?: keyof typeof WIDTHS;
	className?: string;
	children: ReactNode;
}) {
	return (
		<div
			aria-busy="true"
			data-testid="route-skeleton"
			className={cn("mx-auto w-full", WIDTHS[width])}
		>
			<SkeletonExit>
				<div className={cn("space-y-6", className)}>{children}</div>
			</SkeletonExit>
		</div>
	);
}

/** A compact PageHeader's right-aligned action row (buttons, a select). */
export function ActionsSkeleton({
	widths = ["w-36"],
	size = "default",
}: {
	widths?: string[];
	size?: "default" | "sm";
}) {
	return (
		<div className="flex justify-end gap-2">
			{widths.map((w, i) => (
				<Skeleton
					key={i}
					className={cn("rounded-full", size === "sm" ? "h-8" : "h-10", w)}
				/>
			))}
		</div>
	);
}

/** The default PageHeader: title and an optional description line. */
export function HeaderSkeleton({
	description = true,
	center = false,
}: {
	description?: boolean;
	center?: boolean;
}) {
	return (
		<div className={cn("space-y-1.5", center && "flex flex-col items-center")}>
			<Skeleton className="h-9 w-64 max-w-full md:h-11" />
			{description && <Skeleton className="h-6 w-96 max-w-full" />}
		</div>
	);
}

/** A section title inside a card (h3 text-lg + text-sm description). */
export function TitleSkeleton({
	description = true,
}: {
	description?: boolean;
}) {
	return (
		<div className="space-y-1">
			<Skeleton className="h-7 w-40" />
			{description && <Skeleton className="h-5 w-72 max-w-full" />}
		</div>
	);
}

/** Label + input, as `Field` renders them. */
export function FieldSkeleton({ label = true }: { label?: boolean }) {
	return (
		<div className="space-y-2.5">
			{label && <Skeleton className="h-4 w-24" />}
			<Skeleton className="h-10 w-full" />
		</div>
	);
}

/**
 * The body of a settings form (title, fields, save button) — for a form
 * whose Card the page already renders.
 */
export function FormFieldsSkeleton({
	fields = 1,
	title = true,
	action = true,
}: {
	fields?: number;
	title?: boolean;
	action?: boolean;
}) {
	return (
		<div className="space-y-6">
			{title && <TitleSkeleton />}
			<div className="flex flex-col gap-7">
				{Array.from({ length: fields }, (_, i) => (
					<FieldSkeleton key={i} />
				))}
			</div>
			{action && <Skeleton className="h-10 w-24 rounded-full" />}
		</div>
	);
}

/** A settings card (`Card py-0` + `CardContent p-6 md:p-8`) around any body. */
export function CardSkeleton({
	children,
	className,
}: {
	children: ReactNode;
	className?: string;
}) {
	return (
		<Card className="py-0">
			<CardContent className={cn("space-y-6 p-6 md:p-8", className)}>
				{children}
			</CardContent>
		</Card>
	);
}

/** A bordered, divided list (members, invitations, sessions, passkeys). */
export function ListSkeleton({
	rows = 3,
	action = false,
	label = false,
}: {
	rows?: number;
	/** Each row ends in a control (select, button). */
	action?: boolean;
	/** A small heading above the list. */
	label?: boolean;
}) {
	return (
		<div>
			{label && <Skeleton className="mb-2 h-5 w-32" />}
			<div className="divide-y overflow-hidden rounded-xl border">
				{Array.from({ length: rows }, (_, i) => (
					<div key={i} className="flex items-center justify-between gap-4 p-3">
						<div className="min-w-0 flex-1 space-y-1.5">
							<Skeleton className="h-4 w-40 max-w-full" />
							<Skeleton className="h-3 w-56 max-w-full" />
						</div>
						{action && <Skeleton className="h-8 w-20 rounded-full" />}
					</div>
				))}
			</div>
		</div>
	);
}

/** A data table in a card: muted header row and body rows. */
export function TableSkeleton({
	rows = 5,
	columns = 4,
	card = true,
}: {
	rows?: number;
	columns?: number;
	card?: boolean;
}) {
	const cols = Array.from({ length: columns }, (_, i) => i);
	const table = (
		<div className="w-full">
			<div className="flex gap-4 bg-muted/50 px-4 py-3">
				{cols.map((c) => (
					<Skeleton key={c} className="h-4 flex-1" />
				))}
			</div>
			{Array.from({ length: rows }, (_, r) => (
				<div key={r} className="flex items-center gap-4 border-t px-4 py-3">
					{cols.map((c) => (
						<Skeleton key={c} className="h-5 flex-1" />
					))}
				</div>
			))}
		</div>
	);
	if (!card) return table;
	return <Card className="overflow-hidden py-0">{table}</Card>;
}

/** Stacked cards (webhooks, notification groups) of a fixed height. */
export function CardStackSkeleton({
	count = 2,
	className = "h-32",
}: {
	count?: number;
	className?: string;
}) {
	return (
		<div className="space-y-4">
			{Array.from({ length: count }, (_, i) => (
				<Skeleton key={i} className={cn("w-full rounded-2xl", className)} />
			))}
		</div>
	);
}

/** A grid of equal tiles (organizations, plans, credit balances). */
export function GridSkeleton({
	count = 3,
	className = "h-24",
	grid = "md:grid-cols-2 lg:grid-cols-3",
}: {
	count?: number;
	className?: string;
	grid?: string;
}) {
	return (
		<div className={cn("grid gap-4", grid)}>
			{Array.from({ length: count }, (_, i) => (
				<Skeleton key={i} className={cn("w-full rounded-2xl", className)} />
			))}
		</div>
	);
}
