import { config } from "@fuutu/config";
import { paymentsConfig } from "@fuutu/payments/config";

// A spec of a switched-off module skips itself, so an app that ships it off needs no `app-excluded` entry.
const FEATURES = {
	aiChat: { enabled: config.features.aiChat, routes: ["/chat"] },
	crm: { enabled: config.features.crm, routes: ["/crm"] },
	credits: {
		enabled: paymentsConfig.creditsEnabled,
		routes: ["/settings/credits"],
	},
	webhooks: {
		enabled: config.features.webhooks,
		routes: ["/settings/webhooks"],
	},
} as const;

export type GatedFeature = keyof typeof FEATURES;

/** `test.skip(...featureOff("crm"))` */
export function featureOff(feature: GatedFeature): [boolean, string] {
	return [!FEATURES[feature].enabled, `config.features.${feature} is off`];
}

const ORG_PREFIX = /^\/organizations\/[^/]+(?=\/)/;

/** Skipped when a switched-off module owns the route (personal or `/organizations/<slug>/…`). */
export function routeOff(route: string): [boolean, string] {
	const path = route.split("?")[0]?.replace(ORG_PREFIX, "") ?? route;
	for (const feature of Object.keys(FEATURES) as GatedFeature[]) {
		const owns = FEATURES[feature].routes.some(
			(prefix) => path === prefix || path.startsWith(`${prefix}/`),
		);
		if (owns) return featureOff(feature);
	}
	return [false, ""];
}
