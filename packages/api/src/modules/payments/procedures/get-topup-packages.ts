import { CREDIT_TOPUPS } from "@fuutu/payments";
import { getCreditTopupPriceId } from "@fuutu/payments/config.server";
import { z } from "zod";
import { protectedProcedure } from "../../../orpc/procedures";
import { warnMetersWithoutTopupOnce } from "../topup-setup";

export const getTopupPackages = protectedProcedure
	.route({
		method: "GET",
		path: "/payments/topup-packages",
		tags: ["Payments"],
		summary: "Get available top-up packages",
		description: "Returns a list of available credit top-up packages.",
	})
	.input(z.object({}).optional())
	.handler(async () => {
		// Operator information: the server log only, never this response.
		warnMetersWithoutTopupOnce();
		// Never the env var name or the provider priceId: prices resolve server-side from the topup `id`.
		const packages = CREDIT_TOPUPS.filter(
			(topup) => getCreditTopupPriceId(topup.id) !== undefined,
		).map((topup) => ({
			id: topup.id,
			meterKey: topup.meterKey,
			amount: topup.amount,
			displayPrice: topup.displayPrice,
			popular: topup.popular,
		}));

		return { packages };
	});
