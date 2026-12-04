import { Loader2Icon } from "lucide-react";
import type * as React from "react";
import { cn } from "../lib/utils";

/** Busy indicator — pass a translated `aria-label`. */
function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
	return (
		<Loader2Icon
			role="status"
			className={cn(
				"size-4 animate-spin motion-reduce:animate-none",
				className,
			)}
			{...props}
		/>
	);
}

export { Spinner };
