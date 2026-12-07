import type * as React from "react";

export type BillingInterval = "month" | "year";

export interface PricingTier {
	id: string;
	name: string;
	description?: string;
	price: string;
	priceSuffix?: string;
	yearlyPrice?: string;
	yearlyPriceSuffix?: string;
	features: string[];
	/** Catalog feature ids, parallel to `features`. */
	featureIds?: string[];
	highlighted?: boolean;
	ctaLabel: string;
	ctaHref?: string;
	/** "year" only when the tier has a yearlyPrice. */
	onCtaClick?: (interval?: BillingInterval) => void;
	disabled?: boolean;
	ctaPending?: boolean;
	/** Read to screen readers while `ctaPending`. */
	ctaPendingLabel?: string;
	icon?: React.ComponentType<{ className?: string }>;
	seatCount?: number;
}

/** `values` by tier id: true, false, or a limit label. */
export interface FeatureMatrixRow {
	id: string;
	label: string;
	tooltip?: string;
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
	/** `billingType: "custom"` tiers render as a banner. */
	tiers: PricingTier[];
	className?: string;
	popularLabel?: string;
	/** Required for the "see all" link. */
	moreLabel?: string;
	pricingHref?: string;
	/** Required for the "see all" link. */
	seeAllLabel?: string;
	enterpriseHighlights?: { label: string; description: string }[];
	/** Seat count is hidden when absent. */
	seatLabel?: (seatCount: number) => string;
	LinkComponent?: LinkComponent;
	monthlyLabel: string;
	yearlyLabel: string;
	/** E.g. "Save 20%". */
	yearlyBadge?: string;
}

export interface PricingFullProps {
	tiers: PricingTier[];
	featureMatrix: FeatureMatrixRow[];
	featureGroupLabels?: Record<string, string>;
	className?: string;
	popularLabel?: string;
	/** The video button is hidden when absent. */
	watchLabel?: string;
	/** Replaces "—" display prices. */
	customPriceLabel?: string;
	playLabel?: string;
	pauseLabel?: string;
	videoTitle?: string;
	LinkComponent?: LinkComponent;
	monthlyLabel: string;
	yearlyLabel: string;
	/** E.g. "Save 20%". */
	yearlyBadge?: string;
}
