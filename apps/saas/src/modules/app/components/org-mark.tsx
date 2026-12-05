"use client";

import { Avatar, AvatarFallback, AvatarImage } from "@fuutu/ui";
import { cn } from "@fuutu/utils/cn";
import { Building2, User } from "lucide-react";

const SIZES = {
	xs: "size-6 rounded-md text-[10px]",
	sm: "size-8 rounded-lg text-xs",
	md: "size-10 rounded-lg text-sm",
	lg: "size-14 rounded-xl text-lg",
} as const;

/** Up to two initials of a name ("Acme Robotics" → "AR"). */
export function orgInitials(name: string): string {
	return name
		.split(/\s+/)
		.filter(Boolean)
		.slice(0, 2)
		.map((part) => part[0]?.toUpperCase() ?? "")
		.join("");
}

/**
 * The context mark used wherever the app says "where am I": an org's
 * logo, else its initials on the primary fill; `personal` shows the user
 * icon on a muted fill, `none` (forced organizations mode outside an org
 * route — there is no personal workspace) a building icon. Decorative —
 * the name next to it is the label.
 */
export function OrgMark({
	name,
	logo,
	size = "sm",
	personal = false,
	none = false,
	className,
}: {
	name: string;
	logo?: string | null;
	size?: keyof typeof SIZES;
	personal?: boolean;
	none?: boolean;
	className?: string;
}) {
	const muted = personal || none;
	return (
		<Avatar aria-hidden="true" className={cn(SIZES[size], className)}>
			{logo && !muted ? <AvatarImage src={logo} alt="" /> : null}
			<AvatarFallback
				className={cn(
					"rounded-[inherit] font-bold",
					muted
						? "bg-muted text-muted-foreground"
						: "bg-primary text-primary-foreground",
				)}
			>
				{none ? (
					<Building2 className="size-4" />
				) : personal ? (
					<User className="size-4" />
				) : (
					orgInitials(name)
				)}
			</AvatarFallback>
		</Avatar>
	);
}
