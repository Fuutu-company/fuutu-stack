import { OnboardingSkeleton } from "@/modules/app/components/route-skeletons";
import { RouteSkeleton } from "@/modules/app/components/skeletons";

export default function Loading() {
	return (
		<RouteSkeleton
			width="full"
			className="container mx-auto px-4 py-12 md:py-20"
		>
			<OnboardingSkeleton />
		</RouteSkeleton>
	);
}
