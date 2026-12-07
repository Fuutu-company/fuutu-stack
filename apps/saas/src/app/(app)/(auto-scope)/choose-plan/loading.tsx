import { ChoosePlanSkeleton } from "@/modules/app/components/route-skeletons";
import { RouteSkeleton } from "@/modules/app/components/skeletons";

export default function Loading() {
	return (
		<RouteSkeleton width="6xl" className="space-y-8">
			<ChoosePlanSkeleton />
		</RouteSkeleton>
	);
}
