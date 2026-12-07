import { WCAG_AA } from "./color";
import { TOAST_STATUS_TOKENS } from "./toast-tint";

/**
 * A token pair (names without `--`) that must reach `min` contrast. `effective`
 * measures what components really render (alpha fills, blends, tints) over
 * background, card and popover; the worst ratio counts.
 */
export type EffectiveKind =
	| "destructive-fill"
	| "primary-hover-blend"
	| "primary-band-tile"
	| "focus-ring"
	| "toast-tint";

export type ContrastPair = {
	fg: string;
	bg: string;
	min: number;
	effective?: EffectiveKind;
};

const text = (fg: string, bg: string): ContrastPair => ({
	fg,
	bg,
	min: WCAG_AA.text,
});
const ui = (fg: string, bg: string): ContrastPair => ({
	fg,
	bg,
	min: WCAG_AA.ui,
});

const TEXT_ON_SURFACES = ["background", "card"] as const;
const CHARTS = ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5"] as const;
/** `bg-area-<a>` with `text-area-<a>-foreground` (brand.css block 3). */
const AREAS = ["users", "billing", "ai", "api"] as const;

export const CONTRAST_PAIRS: readonly ContrastPair[] = [
	text("foreground", "background"),
	text("card-foreground", "card"),
	text("popover-foreground", "popover"),
	text("primary-foreground", "primary"),
	text("secondary-foreground", "secondary"),
	text("muted-foreground", "muted"),
	text("accent-foreground", "accent"),
	text("sidebar-foreground", "sidebar"),
	text("sidebar-primary-foreground", "sidebar-primary"),
	text("sidebar-accent-foreground", "sidebar-accent"),
	text("success-foreground", "success"),
	text("warning-foreground", "warning"),
	text("info-foreground", "info"),
	...["muted-foreground", "primary", "destructive", "success"].flatMap((fg) =>
		TEXT_ON_SURFACES.map((bg) => text(fg, bg)),
	),
	{ ...text("white", "destructive"), effective: "destructive-fill" },
	{
		...text("primary-foreground", "primary"),
		effective: "primary-hover-blend",
	},
	{
		...text("primary-foreground", "primary"),
		effective: "primary-band-tile",
	},
	...AREAS.flatMap((area) => [
		text(`area-${area}-foreground`, `area-${area}`),
		...TEXT_ON_SURFACES.map((bg) => text(`area-${area}-foreground`, bg)),
	]),
	...Object.values(TOAST_STATUS_TOKENS).flatMap((status) =>
		["popover-foreground", "muted-foreground"].map(
			(fg): ContrastPair => ({ ...text(fg, status), effective: "toast-tint" }),
		),
	),
	ui("ring", "background"),
	{ ...ui("ring", "background"), effective: "focus-ring" },
	ui("sidebar-ring", "sidebar"),
	ui("input", "background"),
	ui("input", "card"),
	...CHARTS.flatMap((chart) => TEXT_ON_SURFACES.map((bg) => ui(chart, bg))),
];
