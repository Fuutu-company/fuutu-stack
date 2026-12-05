import type * as React from "react";

/** Billing interval emitted by CTA handlers — mirrors the checkout contract. */
export type BillingInterval = "month" | "year";

export interface PricingTier {
	id: string;
	name: string;
	description?: string;
	price: string;
	priceSuffix?: string;
	/** Optional yearly price shown when billing toggle is switched to yearly. */
	yearlyPrice?: string;
	yearlyPriceSuffix?: string;
	/** Localized feature label strings for compact display. */
	features: string[];
	/** Parallel array of catalog feature IDs — for matrix/tooltip rendering. */
	featureIds?: string[];
	highlighted?: boolean;
	ctaLabel: string;
	ctaHref?: string;
	/** Receives the billing interval the toggle was set to ("year" only when the tier has a yearlyPrice). */
	onCtaClick?: (interval?: BillingInterval) => void;
	disabled?: boolean;
	/** The CTA's action is in flight: spinner at the same width. */
	ctaPending?: boolean;
	/** Read to screen readers while `ctaPending` ("Redirecting…"). */
	ctaPendingLabel?: string;
	/** Optional Lucide-style icon rendered as plan identity mark. */
	icon?: React.ComponentType<{ className?: string }>;
	/** Seat count for seat-based plans (e.g. "5 seats"). */
	seatCount?: number;
}

/**
 * A feature row in the full comparison matrix (pricing page variant).
 * `values` keyed by tier id: true = included, false = not included, string = limit label.
 */
export interface FeatureMatrixRow {
	id: string;
	label: string;
	/** Short description shown in tooltip. */
	tooltip?: string;
	/** Optional video URL — opens a MediaFrame dialog when clicked. */
	videoSrc?: string;
	group?: string;
	values: Record<string, boolean | string>;
}

export type LinkComponent = React.ComponentType<{
	href: string;
	children: React.ReactNode;
	className?: string;
}>;

export interface PricingCompactProps {
	/** All tiers — enterprise (billingType:"custom") auto-detected and rendered as banner. */
	tiers: PricingTier[];
	className?: string;
	popularLabel?: string;
	/** Localized "…and N more features" suffix for the compact list. Required for the "see all" link to render. */
	moreLabel?: string;
	/** href to the full pricing page (used in "see all" link inside compact cards). */
	pricingHref?: string;
	/** Localized "See all" link label. Required for the "see all" link to render. */
	seeAllLabel?: string;
	/** Localized labels for Enterprise highlights (shown in the full-width banner). */
	enterpriseHighlights?: { label: string; description: string }[];
	/** Formats a seat count into a localized label (e.g. "(n) => `${n} seats`"). Seat count is hidden when absent. */
	seatLabel?: (seatCount: number) => string;
	LinkComponent?: LinkComponent;
	/** Localized label for the monthly billing toggle option. */
	monthlyLabel: string;
	/** Localized label for the yearly billing toggle option. */
	yearlyLabel: string;
	/** Optional badge text shown on the yearly toggle (e.g. "Save 20%"). */
	yearlyBadge?: string;
}

export interface PricingFullProps {
	tiers: PricingTier[];
	featureMatrix: FeatureMatrixRow[];
	featureGroupLabels?: Record<string, string>;
	className?: string;
	popularLabel?: string;
	/** Localized "Watch demo" label shown on features that have videoSrc. The video button is hidden when absent. */
	watchLabel?: string;
	/** Replaces "—" display prices (e.g. enterprise custom pricing). Falls back to the raw placeholder. */
	customPriceLabel?: string;
	/** Accessible label for the play button inside feature-demo videos. */
	playLabel?: string;
	/** Accessible label for the pause button inside feature-demo videos. */
	pauseLabel?: string;
	/** Accessible title for feature-demo video embeds. */
	videoTitle?: string;
	LinkComponent?: LinkComponent;
	/** Localized label for the monthly billing toggle option. */
	monthlyLabel: string;
	/** Localized label for the yearly billing toggle option. */
	yearlyLabel: string;
	/** Optional badge text shown on the yearly toggle (e.g. "Save 20%"). */
	yearlyBadge?: string;
}
