import { config } from "@fuutu/config";
import { appKitRoutes } from "../app-site-links";

export const KIT_ROUTES = ["pricing", "blog", "changelog", "contact"] as const;

export type KitRoute = (typeof KIT_ROUTES)[number];

/** `pricing` also needs `config.features.payments`. */
export function isKitRouteEnabled(route: KitRoute): boolean {
	if (appKitRoutes[route] === false) return false;
	if (route === "pricing" && !config.features.payments) return false;
	return true;
}

/** False for a path (hash and query ignored) under a disabled kit page. */
export function isKitPathEnabled(path: string): boolean {
	const segment = path.split(/[?#]/)[0]?.split("/")[1];
	const route = KIT_ROUTES.find((candidate) => candidate === segment);
	return route === undefined || isKitRouteEnabled(route);
}
