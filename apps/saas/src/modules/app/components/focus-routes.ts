/** Shell without navigation: a flow to finish, not leave via the sidebar. */
export const FOCUSED_ROUTES = ["/onboarding"] as const;

export function isFocusedRoute(pathname: string): boolean {
	return FOCUSED_ROUTES.some(
		(route) => pathname === route || pathname.startsWith(`${route}/`),
	);
}
