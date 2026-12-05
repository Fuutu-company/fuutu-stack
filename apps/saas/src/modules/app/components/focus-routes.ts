/**
 * Routes that render the shell without navigation: a guided flow the user
 * should finish (or sign out of), not leave through the sidebar. The shell
 * keeps the top bar controls and the impersonation banner.
 */
export const FOCUSED_ROUTES = ["/onboarding"] as const;

export function isFocusedRoute(pathname: string): boolean {
	return FOCUSED_ROUTES.some(
		(route) => pathname === route || pathname.startsWith(`${route}/`),
	);
}
