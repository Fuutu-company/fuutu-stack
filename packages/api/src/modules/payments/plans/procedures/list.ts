import {
	getFallbackChain,
	getMessagesForLocale,
	getRoutableLocales,
} from "@fuutu/i18n";
import { i18nConfig } from "@fuutu/i18n/config";
import { PLANS, type Plan, type PlanId } from "@fuutu/payments/config";
import {
	buildPricingTiers,
	type PlanTranslations,
} from "@fuutu/payments/plans";
import { z } from "zod";
import { publicProcedure } from "../../../../orpc/procedures";
import { listPlansOutputSchema } from "../schema";

type PlanMessages = Partial<Record<string, Partial<PlanTranslations>>>;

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
		const messages = (await getMessagesForLocale(
			locale,
			"saas",
		)) as unknown as {
			payments?: { plans?: PlanMessages };
		};
		const plans = messages.payments?.plans ?? {};
		const tiers = buildPricingTiers({
			audience: "saas",
			t: (id) => ({
				name: plans[id]?.name ?? id,
				description: plans[id]?.description ?? "",
				priceSuffix: plans[id]?.priceSuffix,
				yearlyPriceSuffix: plans[id]?.yearlyPriceSuffix,
				featureLabels: plans[id]?.featureLabels ?? {},
				ctaLabel: plans[id]?.ctaLabel ?? "",
			}),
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
