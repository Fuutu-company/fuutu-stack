import { Skeleton } from "@fuutu/ui";

export default function Loading() {
	return (
		<div className="-mx-4 -mt-4 -mb-10 md:-mx-8 md:mt-0">
			<Skeleton className="h-[calc(100dvh-3.5rem)] w-full rounded-none" />
		</div>
	);
}
