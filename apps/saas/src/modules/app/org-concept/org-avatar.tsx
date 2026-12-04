"use client";

import { Avatar, AvatarFallback, AvatarImage } from "@fuutu/ui";
import { cn } from "@fuutu/utils/cn";
import { User } from "lucide-react";
import { initials } from "./mock-data";

const SIZES = {
	sm: "size-6 rounded-md text-[10px]",
	md: "size-10 rounded-lg text-sm",
	lg: "size-14 rounded-xl text-lg",
} as const;

/** Square org mark: the logo when there is one, else the initials. */
export function OrgAvatar({
	name,
	logo,
	size = "md",
	personal = false,
}: {
	name: string;
	logo: string | null;
	size?: keyof typeof SIZES;
	personal?: boolean;
}) {
	return (
		<Avatar className={SIZES[size]}>
			{logo ? <AvatarImage src={logo} alt={name} /> : null}
			<AvatarFallback
				className={cn(
					"rounded-[inherit] font-bold",
					personal
						? "bg-muted text-muted-foreground"
						: "bg-primary text-primary-foreground",
				)}
			>
				{personal ? <User className="size-4" /> : initials(name)}
			</AvatarFallback>
		</Avatar>
	);
}
