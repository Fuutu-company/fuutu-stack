import { config } from "@fuutu/config";
import type { EvlogOrpcContext } from "@fuutu/logs/orpc";
import { paymentsConfig } from "@fuutu/payments/config";
import { type ContractRouter, ORPCError, os, type Router } from "@orpc/server";
import type { Context } from "../../context";

/** Modules a `config.features` flag can switch off; off, every procedure answers NOT_FOUND. */
export type GatedFeature =
	| "aiChat"
	| "crm"
	| "credits"
	| "webhooks"
	| "manualBilling";

/** Read at call time, so a flag flip in tests or config applies per request. */
export function isFeatureEnabled(feature: GatedFeature): boolean {
	switch (feature) {
		case "aiChat":
			return config.features.aiChat;
		case "crm":
			return config.features.crm;
		case "webhooks":
			return config.features.webhooks;
		case "credits":
			return paymentsConfig.creditsEnabled;
		case "manualBilling":
			return paymentsConfig.manualBilling.enabled;
	}
}

type ProcedureContext = Context & Partial<EvlogOrpcContext>;

const base = os.$context<ProcedureContext>();

/** NOT_FOUND while `feature` is off. */
export function requireFeature(feature: GatedFeature) {
	return base.middleware(({ next }) => {
		if (!isFeatureEnabled(feature)) {
			throw new ORPCError("NOT_FOUND", { message: "Not found" });
		}
		return next();
	});
}

/** Gates every procedure of `router`; runs before auth so a disabled module does not reveal itself. */
export function featureRouter<
	T extends Router<ContractRouter<Record<never, never>>, ProcedureContext>,
>(feature: GatedFeature, router: T) {
	return base.use(requireFeature(feature)).router(router);
}
