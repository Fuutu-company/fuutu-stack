import { InvoicesSkeleton } from "@/modules/app/components/route-skeletons";
import { RouteSkeleton } from "@/modules/app/components/skeletons";

export default function Loading() {
	return (
		<RouteSkeleton width="4xl">
			<InvoicesSkeleton />
		</RouteSkeleton>
	);
}
