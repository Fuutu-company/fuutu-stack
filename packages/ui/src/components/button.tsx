import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";

import { cn } from "../lib/utils";
import { SuccessCheck } from "./success-check";

const buttonVariants = cva(
	"inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full font-semibold text-sm outline-none transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-out focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 active:not-aria-[haspopup]:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 motion-reduce:transition-none motion-reduce:active:scale-100 dark:aria-invalid:ring-destructive/40 [&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0",
	{
		variants: {
			variant: {
				default: "bg-primary text-primary-foreground hover:bg-primary/90",
				destructive:
					"bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:bg-destructive/60 dark:focus-visible:ring-destructive/40",
				outline:
					"border bg-card shadow-xs hover:bg-accent hover:text-accent-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
				secondary:
					"bg-secondary text-secondary-foreground hover:bg-secondary/80",
				ghost:
					"hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50",
				link: "text-primary underline underline-offset-4 hover:decoration-2",
			},
			size: {
				default: "h-10 px-5 py-2 has-[>svg]:px-4",
				xs: "h-7 gap-1 px-2.5 text-xs has-[>svg]:px-2 [&_svg:not([class*='size-'])]:size-3",
				sm: "h-8 gap-1.5 px-3.5 has-[>svg]:px-3",
				lg: "h-11 px-6 has-[>svg]:px-5",
				icon: "size-10",
				"icon-xs": "size-7 [&_svg:not([class*='size-'])]:size-3",
				"icon-sm": "size-8",
				"icon-lg": "size-11",
			},
		},
		defaultVariants: {
			variant: "default",
			size: "default",
		},
	},
);

/**
 * Async feedback for a button that starts work. `pending` swaps the label
 * for a spinner and `success` for a drawn check; the label stays in the
 * layout (invisible), so the button never changes width. A pending button
 * keeps focus (aria-disabled, not disabled) and ignores clicks;
 * `pendingLabel` ("Saving…") is read to screen readers while it works.
 * Leave `status` unset for a plain button: the markup is then unchanged.
 * `useButtonStatus` derives the status from a pending flag.
 */
type ButtonStatus = "idle" | "pending" | "success";

function Button({
	className,
	variant = "default",
	size = "default",
	asChild = false,
	status,
	pendingLabel,
	children,
	onClick,
	...props
}: React.ComponentProps<"button"> &
	VariantProps<typeof buttonVariants> & {
		asChild?: boolean;
		status?: ButtonStatus;
		/** Read to screen readers while `status` is "pending". */
		pendingLabel?: string;
	}) {
	const Comp = asChild ? Slot : "button";
	const withStatus = status !== undefined && !asChild;
	const busy = withStatus && status !== "idle";
	// Only set what is defined: an `undefined` prop would reach an asChild
	// child through Slot and overwrite the child's own handler or state.
	const statusProps = withStatus
		? {
				"data-status": status,
				"aria-busy": busy && status === "pending" ? true : undefined,
				"aria-disabled": busy ? true : props["aria-disabled"],
			}
		: {};
	const clickProps = busy
		? {
				onClick: (event: React.MouseEvent<HTMLButtonElement>) =>
					event.preventDefault(),
			}
		: onClick
			? { onClick }
			: {};

	return (
		<Comp
			data-slot="button"
			data-variant={variant}
			data-size={size}
			{...props}
			{...statusProps}
			{...clickProps}
			className={cn(
				buttonVariants({ variant, size, className }),
				withStatus && "relative",
			)}
		>
			{withStatus ? (
				<>
					<span
						className={cn(
							"inline-flex items-center justify-center gap-[inherit] transition-[opacity,transform] duration-(--duration-fast) ease-standard",
							busy && "scale-95 opacity-0",
						)}
					>
						{children}
					</span>
					{status === "pending" && pendingLabel && (
						<span className="sr-only">{pendingLabel}</span>
					)}
					<span
						aria-hidden="true"
						className="pointer-events-none absolute inset-0 flex items-center justify-center"
					>
						{status === "pending" && (
							<span className="motion-fade">
								<ButtonSpinner />
							</span>
						)}
						{status === "success" && <SuccessCheck className="size-4" />}
					</span>
				</>
			) : (
				children
			)}
		</Comp>
	);
}

function ButtonSpinner() {
	return (
		<svg
			viewBox="0 0 16 16"
			fill="none"
			aria-hidden="true"
			className="size-4 animate-spin [animation-duration:700ms] motion-reduce:animate-none"
		>
			<circle
				cx="8"
				cy="8"
				r="6.5"
				stroke="currentColor"
				strokeOpacity="0.25"
				strokeWidth="2"
			/>
			<path
				d="M14.5 8A6.5 6.5 0 0 0 8 1.5"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinecap="round"
			/>
		</svg>
	);
}

export { Button, type ButtonStatus, buttonVariants };
