import { CrmSkeleton } from "@/modules/app/components/route-skeletons";
import { RouteSkeleton } from "@/modules/app/components/skeletons";

export default function Loading() {
	return (
		<RouteSkeleton width="full">
			<CrmSkeleton />
		</RouteSkeleton>
	);
}
