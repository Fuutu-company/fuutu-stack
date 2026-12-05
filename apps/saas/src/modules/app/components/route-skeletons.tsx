import { Card, CardContent, Skeleton } from "@fuutu/ui";
import {
	ActionsSkeleton,
	CardSkeleton,
	CardStackSkeleton,
	FormFieldsSkeleton,
	GridSkeleton,
	HeaderSkeleton,
	ListSkeleton,
	TableSkeleton,
	TitleSkeleton,
} from "./skeletons";

/**
 * One skeleton per page, shaped like the loaded page. Each is rendered by
 * the route's `loading.tsx` (inside `RouteSkeleton`) and by the page's
 * client component while its data loads — the same boxes both times.
 */

/** Org settings → General: logo card + name form. */
export function OrgGeneralSkeleton() {
	return (
		<>
			<CardSkeleton>
				<TitleSkeleton />
				<div className="flex items-center gap-4">
					<Skeleton className="size-16 rounded-2xl" />
					<Skeleton className="h-8 w-32 rounded-full" />
				</div>
			</CardSkeleton>
			<CardSkeleton>
				<FormFieldsSkeleton fields={1} />
			</CardSkeleton>
		</>
	);
}

/** Org settings → Members: invite form + member list. */
export function MembersSkeleton() {
	return (
		<CardSkeleton>
			<div className="flex flex-col gap-3 sm:flex-row">
				<Skeleton className="h-10 flex-1" />
				<Skeleton className="h-10 sm:w-32" />
				<Skeleton className="h-10 w-28 rounded-full" />
			</div>
			<ListSkeleton rows={2} action label />
		</CardSkeleton>
	);
}

/** Org settings → Danger zone: one destructive panel. */
export function DangerSkeleton() {
	return <Skeleton className="h-36 w-full rounded-2xl" />;
}

/** Org / user billing: current plan, plan picker, enterprise card. */
export function BillingSkeleton() {
	return (
		<>
			<CardSkeleton>
				<div className="flex items-center justify-between gap-4">
					<Skeleton className="h-10 w-48" />
					<Skeleton className="h-6 w-24 rounded-full" />
				</div>
				<Skeleton className="h-16 w-full rounded-xl" />
			</CardSkeleton>
			<TitleSkeleton />
			<Skeleton className="mx-auto h-9 w-48 rounded-full" />
			<GridSkeleton count={2} grid="md:grid-cols-2" className="h-96" />
			<Skeleton className="h-40 w-full rounded-2xl" />
		</>
	);
}

/** Credits (user / org): balance cards, top-up packs, history. */
export function CreditsSkeleton() {
	return (
		<>
			<GridSkeleton count={2} grid="md:grid-cols-2" className="h-56" />
			<TitleSkeleton />
			<GridSkeleton count={3} grid="sm:grid-cols-3" className="h-36" />
			<CardStackSkeleton count={1} className="h-80" />
		</>
	);
}

/** API keys (user / org): create action + keys table. */
export function ApiKeysSkeleton() {
	return (
		<>
			<ActionsSkeleton widths={["w-40"]} />
			<ApiKeysContentSkeleton />
		</>
	);
}
export function ApiKeysContentSkeleton() {
	return <TableSkeleton rows={3} columns={6} />;
}

/** Webhooks: add action + endpoint cards. */
export function WebhooksSkeleton() {
	return (
		<>
			<ActionsSkeleton widths={["w-40"]} />
			<WebhooksContentSkeleton />
		</>
	);
}
export function WebhooksContentSkeleton() {
	return <CardStackSkeleton count={2} className="h-32" />;
}

/** Invoices (org / user billing): date filter + table. */
export function InvoicesSkeleton() {
	return (
		<>
			<ActionsSkeleton widths={["w-40"]} />
			<InvoicesContentSkeleton />
		</>
	);
}
export function InvoicesContentSkeleton() {
	return <TableSkeleton rows={4} columns={4} />;
}

/** Org audit log: filter + event table. */
export function AuditLogSkeleton() {
	return (
		<>
			<ActionsSkeleton widths={["w-44"]} />
			<TableSkeleton rows={10} columns={4} />
		</>
	);
}

/** Notifications: mark-all action + rows. */
export function NotificationsSkeleton() {
	return (
		<>
			<ActionsSkeleton widths={["w-32"]} size="sm" />
			<NotificationsContentSkeleton />
		</>
	);
}
export function NotificationsContentSkeleton() {
	return (
		<Card className="overflow-hidden py-0">
			<CardContent className="divide-y p-0">
				{Array.from({ length: 4 }, (_, i) => (
					<div key={i} className="space-y-1.5 p-4">
						<Skeleton className="h-4 w-48" />
						<Skeleton className="h-3 w-full" />
						<Skeleton className="h-3 w-24" />
					</div>
				))}
			</CardContent>
		</Card>
	);
}

/** Organizations list: create action + organization tiles. */
export function OrganizationsSkeleton() {
	return (
		<>
			<ActionsSkeleton widths={["w-48"]} />
			<OrganizationsContentSkeleton />
		</>
	);
}
export function OrganizationsContentSkeleton() {
	return <GridSkeleton count={3} className="h-20" />;
}

/** Admin users / organizations: search and filters over the table, in one card. */
export function AdminTableSkeleton({ filters = 3 }: { filters?: number }) {
	return (
		<Card className="overflow-hidden py-0">
			<CardContent className="space-y-4 p-6">
				<div className="flex flex-col gap-2 md:flex-row">
					<Skeleton className="h-10 flex-1" />
					{Array.from({ length: filters }, (_, i) => (
						<Skeleton key={i} className="h-10 md:w-40" />
					))}
				</div>
				<AdminTableRowsSkeleton />
			</CardContent>
		</Card>
	);
}
/** The table part of an admin list, flush with its card's edges. */
export function AdminTableRowsSkeleton() {
	return (
		<div className="-mx-6 border-t">
			<TableSkeleton rows={4} columns={5} card={false} />
		</div>
	);
}

/** Admin audit logs: six filters over the event table, in one card. */
export function AdminAuditLogsSkeleton() {
	return (
		<Card className="overflow-hidden py-0">
			<CardContent className="space-y-4 p-6">
				<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
					{Array.from({ length: 6 }, (_, i) => (
						<div key={i} className="space-y-2">
							<Skeleton className="h-4 w-28" />
							<Skeleton className="h-10 w-full" />
						</div>
					))}
				</div>
				<AdminTableRowsSkeleton />
			</CardContent>
		</Card>
	);
}

/** An admin activity tab: a timeline of audit events. */
export function AdminActivityRowsSkeleton() {
	return (
		<div className="space-y-4">
			{Array.from({ length: 3 }, (_, i) => (
				<div key={i} className="space-y-1.5 border-l-2 pl-4">
					<Skeleton className="h-4 w-48" />
					<Skeleton className="h-3 w-32" />
				</div>
			))}
		</div>
	);
}

/** Admin user / organization detail: identity card, tabs, facts card. */
export function AdminDetailSkeleton() {
	return (
		<div className="space-y-6">
			<Card className="py-0">
				<CardContent className="flex items-start justify-between gap-4 p-6">
					<div className="flex gap-4">
						<Skeleton className="size-12 rounded-full" />
						<div className="space-y-2">
							<Skeleton className="h-6 w-48" />
							<Skeleton className="h-4 w-40" />
							<Skeleton className="h-5 w-56 rounded-full" />
						</div>
					</div>
					<Skeleton className="h-9 w-28 rounded-full" />
				</CardContent>
			</Card>
			<Skeleton className="h-9 w-full max-w-xl rounded-full" />
			<Skeleton className="h-72 w-full rounded-2xl" />
		</div>
	);
}

/** Admin system: database + versions, providers, jobs, flags. */
export function AdminSystemSkeleton() {
	return (
		<div className="space-y-6">
			<ActionsSkeleton widths={["w-24"]} size="sm" />
			<GridSkeleton count={2} grid="md:grid-cols-2" className="h-32" />
			<Skeleton className="h-48 w-full rounded-2xl" />
			<TableSkeleton rows={6} columns={4} />
		</div>
	);
}

/** CRM: new-contact action, search, contact rows. */
export function CrmSkeleton() {
	return (
		<>
			<ActionsSkeleton widths={["w-36"]} />
			<Card className="overflow-hidden py-0">
				<CardContent className="space-y-4 p-6">
					<Skeleton className="h-10 w-full max-w-sm" />
					<CrmRowsSkeleton />
				</CardContent>
			</Card>
		</>
	);
}
export function CrmRowsSkeleton() {
	return (
		<div className="space-y-2">
			{Array.from({ length: 5 }, (_, i) => (
				<Skeleton key={i} className="h-14 w-full" />
			))}
		</div>
	);
}

/** Chat: conversation rail + thread, the same card height as the page. */
export function ChatSkeleton() {
	return (
		<Card className="h-[calc(100dvh-9rem)] min-h-[28rem] flex-row gap-0 overflow-hidden py-0">
			<div className="hidden w-64 shrink-0 flex-col gap-2 border-r p-3 md:flex">
				<Skeleton className="h-10 w-full rounded-full" />
				{Array.from({ length: 4 }, (_, i) => (
					<Skeleton key={i} className="h-12 w-full" />
				))}
			</div>
			<div className="flex flex-1 flex-col justify-end p-4">
				<Skeleton className="h-12 w-full rounded-full" />
			</div>
		</Card>
	);
}

/** Choose plan: billing toggle, plan cards, enterprise card. */
export function ChoosePlanSkeleton() {
	return (
		<>
			<Skeleton className="mx-auto h-9 w-48 rounded-full" />
			<GridSkeleton count={2} grid="md:grid-cols-2" className="h-96" />
			<Skeleton className="h-40 w-full rounded-2xl" />
		</>
	);
}

/** Account settings (profile tab — the default): profile + email forms. */
export function AccountSettingsSkeleton() {
	return (
		<>
			<Card className="p-6 md:p-8">
				<FormFieldsSkeleton fields={2} />
			</Card>
			<Card className="p-6 md:p-8">
				<FormFieldsSkeleton fields={2} />
			</Card>
		</>
	);
}

/** Onboarding: centered heading, steps, one step card. */
export function OnboardingSkeleton() {
	return (
		<div className="mx-auto flex w-full max-w-lg flex-col gap-6">
			<HeaderSkeleton center />
			<Skeleton className="mx-auto h-7 w-40 rounded-full" />
			<CardSkeleton>
				<FormFieldsSkeleton fields={1} />
			</CardSkeleton>
		</div>
	);
}

/** The app's fallback for a route without its own loading.tsx. */
export function PageSkeleton() {
	return (
		<>
			<HeaderSkeleton />
			<CardSkeleton>
				<FormFieldsSkeleton fields={2} />
			</CardSkeleton>
		</>
	);
}
