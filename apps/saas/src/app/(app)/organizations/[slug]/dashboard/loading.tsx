import { DashboardSkeleton } from "@app/dashboard";
import {
	HeaderSkeleton,
	RouteSkeleton,
} from "@/modules/app/components/skeletons";

export default function Loading() {
	return (
		<RouteSkeleton width="full">
			<HeaderSkeleton />
			<DashboardSkeleton />
		</RouteSkeleton>
	);
}
