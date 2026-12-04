import { Card, CardContent, Skeleton } from "@fuutu/ui";

/**
 * Same boxes as the members page (header, invite form, member rows), so the
 * swap from skeleton to content moves nothing — used by the route's
 * loading.tsx and while the organization query is pending.
 */
export function MembersSkeleton() {
	return (
		<div className="space-y-6" data-testid="members-skeleton">
			<Skeleton className="h-8 w-40" />
			<Card className="py-0">
				<CardContent className="space-y-6 p-6 md:p-8">
					<div className="flex flex-col gap-3 sm:flex-row">
						<Skeleton className="h-10 flex-1 rounded-full" />
						<Skeleton className="h-10 rounded-full sm:w-32" />
						<Skeleton className="h-10 w-28 rounded-full" />
					</div>
					<div>
						<Skeleton className="mb-2 h-5 w-32" />
						<div className="divide-y overflow-hidden rounded-xl border">
							{[0, 1, 2].map((row) => (
								<div key={row} className="space-y-2 p-3">
									<Skeleton className="h-4 w-40" />
									<Skeleton className="h-3 w-56" />
								</div>
							))}
						</div>
					</div>
				</CardContent>
			</Card>
		</div>
	);
}
