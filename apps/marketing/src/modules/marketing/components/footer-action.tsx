import type { AppFooterAction } from "@/lib/site-links";

export const FOOTER_LINK_CLASS =
	"text-muted-foreground transition-colors hover:text-foreground hover:underline hover:underline-offset-4";

export function FooterActionItem({
	action,
	label,
}: {
	action: AppFooterAction;
	label: string;
}) {
	const { Component } = action;
	return (
		<li>
			<Component
				trigger={
					<button
						type="button"
						className={`${FOOTER_LINK_CLASS} cursor-pointer`}
					>
						{label}
					</button>
				}
			/>
		</li>
	);
}
