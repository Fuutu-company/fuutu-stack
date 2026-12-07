import { cn } from "../../lib/utils";
import { ExpandableWrapper } from "./expandable";
import { FrameChrome } from "./frame-chrome";
import { FrameContent } from "./frame-content";
import { FrameIphone } from "./frame-iphone";
import type { DistributiveOmit, MediaFrameProps } from "./types";
import { resolveAutoFilename, toSafeIframeUrl } from "./utils";

/** Placeholder, image, video, iframe or custom children in a frame. Docs: ui/media-frame */
export function MediaFrame({
	chrome = false,
	iphone = false,
	variant = "default",
	imageSrc,
	imageAlt,
	videoSrc,
	iframeSrc,
	showUrl = true,
	autoPlay = false,
	hoverPlay = false,
	label,
	size,
	sizePosition,
	filename,
	width,
	height,
	contentClassName,
	children,
	className,
	expandable = false,
	expandLabel,
	playLabel,
	pauseLabel,
	videoTitle,
}: MediaFrameProps) {
	const autoFilename = resolveAutoFilename({
		filename,
		imageSrc,
		videoSrc,
		iframeSrc,
	});

	// Interactive modes can't sit inside a <button>, so they get a corner control.
	const interactiveContent =
		Boolean(children) ||
		Boolean(iframeSrc && toSafeIframeUrl(iframeSrc)) ||
		(!imageSrc && Boolean(videoSrc));

	let frameContent: React.ReactNode;

	if (iphone) {
		frameContent = (
			<FrameIphone
				variant={variant}
				imageSrc={imageSrc}
				imageAlt={imageAlt}
				videoSrc={videoSrc}
				iframeSrc={iframeSrc}
				showUrl={showUrl}
				autoPlay={autoPlay}
				hoverPlay={hoverPlay}
				label={label}
				size={size}
				sizePosition={sizePosition}
				contentClassName={contentClassName}
				width={width}
				className={className}
				autoFilename={autoFilename}
				playLabel={playLabel}
				pauseLabel={pauseLabel}
				videoTitle={videoTitle}
			>
				{children}
			</FrameIphone>
		);
	} else if (chrome) {
		frameContent = (
			<FrameChrome
				variant={variant}
				imageSrc={imageSrc}
				imageAlt={imageAlt}
				videoSrc={videoSrc}
				iframeSrc={iframeSrc}
				showUrl={showUrl}
				autoPlay={autoPlay}
				hoverPlay={hoverPlay}
				label={label}
				size={size}
				sizePosition={sizePosition}
				height={height}
				contentClassName={contentClassName}
				width={width}
				className={className}
				autoFilename={autoFilename}
				playLabel={playLabel}
				pauseLabel={pauseLabel}
				videoTitle={videoTitle}
			>
				{children}
			</FrameChrome>
		);
	} else {
		frameContent = (
			<div
				style={width ? { width } : undefined}
				className={cn("overflow-visible", className)}
			>
				<FrameContent
					variant={variant}
					imageSrc={imageSrc}
					imageAlt={imageAlt}
					videoSrc={videoSrc}
					iframeSrc={iframeSrc}
					showUrl={showUrl}
					autoPlay={autoPlay}
					hoverPlay={hoverPlay}
					label={label}
					size={size}
					sizePosition={sizePosition}
					height={height}
					contentClassName={contentClassName}
					rounded="rounded-2xl"
					playLabel={playLabel}
					pauseLabel={pauseLabel}
					videoTitle={videoTitle}
				>
					{children}
				</FrameContent>
			</div>
		);
	}

	if (expandable) {
		return (
			<ExpandableWrapper
				ariaLabel={expandLabel}
				interactive={interactiveContent}
			>
				{frameContent}
			</ExpandableWrapper>
		);
	}

	return frameContent;
}

/** @deprecated Use `<MediaFrame chrome />` instead. */
export const MacFrame = (
	props: DistributiveOmit<MediaFrameProps, "chrome">,
) => <MediaFrame {...props} chrome />;
