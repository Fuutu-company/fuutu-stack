import { Skeleton } from "@fuutu/ui";

/**
 * The KPI tiles, chart and cards — the dashboard's pending state and its
 * routes' loading.tsx. A server-safe file of its own, so a loading.tsx
 * does not pull the client dashboard (charts) into every route below it.
 */
export function DashboardSkeleton() {
	return (
		<div aria-hidden="true" className="grid gap-4 lg:grid-cols-12">
			<div className="grid gap-4 md:grid-cols-2 lg:col-span-12 lg:grid-cols-4">
				{Array.from({ length: 4 }).map((_, i) => (
					<Skeleton key={i} className="h-40 rounded-2xl" />
				))}
			</div>
			<Skeleton className="h-96 rounded-2xl lg:col-span-8" />
			<Skeleton className="h-96 rounded-2xl lg:col-span-4" />
			<Skeleton className="h-64 rounded-2xl lg:col-span-6" />
			<Skeleton className="h-64 rounded-2xl lg:col-span-6" />
		</div>
	);
}
