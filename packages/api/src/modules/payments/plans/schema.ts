import { z } from "zod";

// Public response of GET /payments/plans; output-only, so plain numbers are fine.
export const publicPlanSchema = z.object({
	id: z.string(),
	name: z.string(),
	description: z.string(),
	price: z.string().describe('Formatted display price, e.g. "$19".'),
	priceSuffix: z.string().optional(),
	yearlyPrice: z.string().optional(),
	yearlyPriceSuffix: z.string().optional(),
	features: z.array(z.string()),
	featureIds: z.array(z.string()),
	highlighted: z.boolean().optional(),
	ctaLabel: z.string(),
	ctaHref: z.string().optional(),
	disabled: z.boolean().optional(),
	billingType: z.enum(["free", "subscription", "one_time", "custom"]),
	currency: z.string().describe('ISO 4217 code, e.g. "USD".'),
	amount: z
		.number()
		.int()
		.nullable()
		.describe(
			"Price per `interval` in minor units (cents for USD); 0 = free, null = custom price.",
		),
	yearlyAmount: z
		.number()
		.int()
		.nullable()
		.describe(
			"Yearly price in minor units; null when there is no yearly price.",
		),
	interval: z.enum(["month", "year"]).nullable(),
	trialDays: z.number().int().nullable(),
	seatBased: z
		.boolean()
		.describe("True when `amount` is charged per seat (organization member)."),
});

export const listPlansOutputSchema = z.object({
	locale: z.string().describe("Locale the copy is in."),
	items: z.array(publicPlanSchema),
});
