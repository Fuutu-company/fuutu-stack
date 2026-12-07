import { config } from "@fuutu/config";
import { paymentsConfig, personalCreditsEnabled } from "@fuutu/payments/config";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

/** Route prefixes per `config.features` flag; the API side is `featureRouter`. */
const FEATURE_ROUTES = {
	aiChat: { enabled: () => config.features.aiChat, routes: ["/chat"] },
	crm: { enabled: () => config.features.crm, routes: ["/crm"] },
	credits: {
		enabled: () => paymentsConfig.creditsEnabled,
		routes: ["/settings/credits"],
	},
	designSystem: {
		enabled: () => config.features.designSystem,
		routes: ["/design"],
		personalOnly: true,
	},
	webhooks: {
		enabled: () => config.features.webhooks,
		routes: ["/settings/webhooks"],
	},
	// Forced mode bills orgs only; the org credits page stays reachable.
	personalCredits: {
		enabled: personalCreditsEnabled,
		routes: ["/settings/credits"],
		personalOnly: true,
	},
	personalBilling: {
		enabled: () => paymentsConfig.billingAttachedTo === "user",
		routes: ["/settings/billing"],
		personalOnly: true,
	},
} satisfies Record<
	string,
	{ enabled: () => boolean; routes: string[]; personalOnly?: boolean }
>;

export type GatedRouteFeature = keyof typeof FEATURE_ROUTES;

const ORG_PREFIX = /^\/organizations\/[^/]+(?=\/)/;

function within(pathname: string, prefix: string): boolean {
	return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function disabledFeatureForPath(
	pathname: string,
): GatedRouteFeature | null {
	const orgPath = pathname.replace(ORG_PREFIX, "");
	const inOrg = orgPath !== pathname;
	for (const [feature, entry] of Object.entries(FEATURE_ROUTES) as [
		GatedRouteFeature,
		(typeof FEATURE_ROUTES)[GatedRouteFeature],
	][]) {
		if (entry.enabled()) continue;
		if (inOrg && "personalOnly" in entry) continue;
		const path = inOrg ? orgPath : pathname;
		if (entry.routes.some((route) => within(path, route))) return feature;
	}
	return null;
}

/**
 * Call in a layout ABOVE every `loading.tsx`: a page `notFound()` under a
 * Suspense fallback streams with status 200.
 */
export async function notFoundIfFeatureOff(): Promise<void> {
	if (await isFeatureOffRoute()) notFound();
}

/** Like `notFoundIfFeatureOff` without throwing, for the 404 title. */
export async function isFeatureOffRoute(): Promise<boolean> {
	const pathname = (await headers()).get("x-pathname");
	return Boolean(pathname && disabledFeatureForPath(pathname));
}
