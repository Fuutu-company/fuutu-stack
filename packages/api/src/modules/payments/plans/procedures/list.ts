import { buildPricingTiers } from "@fuutu/payments/plans";
import { z } from "zod";
import { publicProcedure } from "../../../../orpc/procedures";

// The API has no i18n, so plan copy stays empty here; the client localizes it with a real resolver.
const noopTranslationResolver = () => ({
	name: "",
	description: "",
	featureLabels: {},
	ctaLabel: "",
});

export const listPlans = publicProcedure
	.route({
		method: "GET",
		path: "/payments/plans",
		tags: ["Payments"],
		summary: "List pricing plans",
		description: "Returns all available pricing tiers for the SaaS audience.",
	})
	.input(z.object({}).optional())
	.handler(async () => {
		const tiers = buildPricingTiers({
			audience: "saas",
			t: noopTranslationResolver,
		});
		return { items: tiers };
	});
