import type { PricingTier } from "./types";

export const SEAT_MIN = 1;
export const SEAT_MAX = 100;

export function clampSeatCount(value: number): number {
	return Math.min(SEAT_MAX, Math.max(SEAT_MIN, Math.trunc(value)));
}

/** Whole currency units from a per-seat price in cents. */
export function computeSeatTotal(
	pricePerSeatCents: number,
	seatCount: number,
): number {
	return (pricePerSeatCents * seatCount) / 100;
}

export function formatAmount(value: number): string {
	return value.toFixed(2);
}

/** Host-injected `locale` keeps SSR and client identical; invalid ISO codes fall back to `<symbol><amount>`. */
export function formatSeatPrice(
	amount: number,
	currency: string,
	fallbackSymbol: string,
	locale: string,
): string {
	try {
		return new Intl.NumberFormat(locale, {
			style: "currency",
			currency,
		}).format(amount);
	} catch {
		return `${fallbackSymbol}${formatAmount(amount)}`;
	}
}

/** Relative, anchor, http(s), mailto and tel only; anything else (javascript:, data:, //) becomes "#". */
export function safeHref(href: string): string {
	const value = href.trim();
	if (value.startsWith("//")) return "#";
	// Everything before the first /, ? or # that ends in ':' is a scheme.
	const scheme = /^[^/?#]*:/.exec(value);
	if (!scheme) return value;
	const name = scheme[0].slice(0, -1).toLowerCase();
	return name === "http" ||
		name === "https" ||
		name === "mailto" ||
		name === "tel"
		? value
		: "#";
}

export function resolveSeatLabel(
	seatCount: number,
	labels: { seat: string; seats: string },
): string {
	return seatCount === 1 ? labels.seat : labels.seats;
}

/** `"—"` / `"-"` prices are custom tiers: `customLabel` wins over the placeholder. */
export function resolveTierDisplay(
	tier: Pick<
		PricingTier,
		"price" | "priceSuffix" | "yearlyPrice" | "yearlyPriceSuffix"
	>,
	isYearly: boolean,
	customLabel?: string,
): { price: string; suffix?: string; isCustom: boolean } {
	const isCustom = tier.price === "—" || tier.price === "-";
	if (isCustom) {
		return { price: customLabel ?? tier.price, suffix: undefined, isCustom };
	}
	const price = isYearly && tier.yearlyPrice ? tier.yearlyPrice : tier.price;
	const suffix =
		isYearly && tier.yearlyPriceSuffix
			? tier.yearlyPriceSuffix
			: tier.priceSuffix;
	return { price, suffix, isCustom };
}
