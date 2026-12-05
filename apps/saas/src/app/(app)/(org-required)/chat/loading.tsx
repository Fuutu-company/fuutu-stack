import { ChatSkeleton } from "@/modules/app/components/route-skeletons";
import { RouteSkeleton } from "@/modules/app/components/skeletons";

export default function Loading() {
	return (
		<RouteSkeleton width="full" className="space-y-4">
			<ChatSkeleton />
		</RouteSkeleton>
	);
}
