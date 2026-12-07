export type SizePosition =
	| "bottom-right"
	| "bottom-left"
	| "top-right"
	| "top-left"
	| "bottom-right-vertical"
	| "bottom-left-vertical";

export type MacFrameVariant =
	| "default"
	| "primary"
	| "violet"
	| "emerald"
	| "amber"
	| "rose";

export type FrameContentProps = {
	variant?: MacFrameVariant;
	imageSrc?: string;
	imageAlt?: string;
	/** Video file or YouTube link. */
	videoSrc?: string;
	/**
	 * Sandboxed iframe, http/https only. New domains need a frame-src CSP entry
	 * in the app's next.config.ts.
	 */
	iframeSrc?: string;
	/** Default: true */
	showUrl?: boolean;
	autoPlay?: boolean;
	hoverPlay?: boolean;
	label?: string;
	/** Editorial size watermark. */
	size?: string;
	sizePosition?: SizePosition;
	/** Omit for aspect-video. */
	height?: number | string;
	contentClassName?: string;
	playLabel?: string;
	pauseLabel?: string;
	/** Defaults to `filename`. */
	videoTitle?: string;
	/** Bypasses all built-in modes. */
	children?: React.ReactNode;
};

export type MediaFrameProps = FrameContentProps & {
	/** macOS-style window chrome. */
	chrome?: boolean;
	/** Mutually exclusive with chrome. */
	iphone?: boolean;
	filename?: string;
	width?: number | string;
	className?: string;
} & (
		| {
				expandable?: false;
				expandLabel?: string;
		  }
		| {
				expandable: boolean;
				expandLabel: string;
		  }
	);

/** Omit that preserves discriminated unions. */
export type DistributiveOmit<T, K extends keyof T> = T extends unknown
	? Omit<T, K>
	: never;

export type InternalContentProps = FrameContentProps & {
	rounded?: string;
	/** Overrides the Tailwind rounded class with a cqi-based radius. */
	roundedStyle?: string;
	filename?: string;
	iphoneFill?: boolean;
};
