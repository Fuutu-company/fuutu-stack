import {
	getFallbackChain,
	getMessagesForLocale,
	getRoutableLocales,
} from "@fuutu/i18n";
import { i18nConfig } from "@fuutu/i18n/config";
import { PLANS, type Plan, type PlanId } from "@fuutu/payments/config";
import { buildPricingTiers } from "@fuutu/payments/plans";
import { z } from "zod";
import { publicProcedure } from "../../../../orpc/procedures";
import { listPlansOutputSchema } from "../schema";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function textRecord(value: unknown): Record<string, string> {
	if (!isRecord(value)) return {};
	return Object.fromEntries(
		Object.entries(value).filter(
			(entry): entry is [string, string] => typeof entry[1] === "string",
		),
	);
}

/** First routable locale of the requested one's fallback chain ("de-AT" → "de"). */
function resolveLocale(requested: string | undefined): string {
	if (!requested) return i18nConfig.defaultLocale;
	const routable: readonly string[] = getRoutableLocales();
	return (
		getFallbackChain(requested).find((locale) => routable.includes(locale)) ??
		i18nConfig.defaultLocale
	);
}

export const listPlans = publicProcedure
	.route({
		method: "GET",
		path: "/payments/plans",
		tags: ["Payments"],
		summary: "List pricing plans",
		description:
			"Returns all available pricing tiers for the SaaS audience, with localized copy and numeric prices.",
	})
	.input(
		z
			.object({
				locale: z
					.string()
					.max(35)
					.optional()
					.describe(
						"BCP-47 locale for the copy; unknown ones fall back to the default.",
					),
			})
			.optional(),
	)
	.output(listPlansOutputSchema)
	.handler(async ({ input }) => {
		const locale = resolveLocale(input?.locale);
		const messages: unknown = await getMessagesForLocale(locale, "saas");
		const plans =
			isRecord(messages) && isRecord(messages.payments)
				? messages.payments.plans
				: undefined;
		const tiers = buildPricingTiers({
			audience: "saas",
			t: (id) => {
				const entry = isRecord(plans) ? plans[id] : undefined;
				const copy = isRecord(entry) ? entry : {};
				return {
					name: text(copy.name) ?? id,
					description: text(copy.description) ?? "",
					priceSuffix: text(copy.priceSuffix),
					yearlyPriceSuffix: text(copy.yearlyPriceSuffix),
					featureLabels: textRecord(copy.featureLabels),
					ctaLabel: text(copy.ctaLabel) ?? "",
				};
			},
		});

		const items = tiers.map((tier) => {
			const plan = PLANS[tier.id as PlanId] as Plan;
			return {
				...tier,
				billingType: plan.billingType,
				currency: plan.currency.toUpperCase(),
				amount: plan.amount < 0 ? null : plan.amount,
				yearlyAmount: plan.yearlyAmount ?? null,
				interval: plan.interval ?? null,
				trialDays: plan.trialDays ?? null,
				seatBased: plan.seatBased === true,
			};
		});
		return { locale, items };
	});
