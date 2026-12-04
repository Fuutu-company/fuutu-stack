import { SkeletonExit } from "@fuutu/ui";
import { MembersSkeleton } from "@/modules/app/organizations/members-skeleton";

export default function Loading() {
	return (
		<div className="mx-auto max-w-4xl">
			<SkeletonExit>
				<MembersSkeleton />
			</SkeletonExit>
		</div>
	);
}
