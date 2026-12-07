export type OriginGuardConfig = {
	/** Internal host under Next.js standalone. */
	requestUrl: string;
	/** BETTER_AUTH_URL. */
	appUrl: string;
	/** CORS_ORIGIN with CORS_CREDENTIALS. */
	corsOrigin: string | undefined;
};

function hostOf(url: string | undefined): string | null {
	if (!url) return null;
	try {
		return new URL(url).host;
	} catch {
		return null;
	}
}

/**
 * CSRF origin check. The public origin is trusted explicitly: Next.js standalone builds `request.url`
 * from HOSTNAME, so behind a proxy it never equals the browser's origin.
 */
export function isOriginAllowed(
	origin: string,
	config: OriginGuardConfig,
): boolean {
	const originHost = hostOf(origin);
	if (!originHost) return false;
	const allowed = [config.requestUrl, config.appUrl, config.corsOrigin]
		.map(hostOf)
		.filter((host): host is string => host !== null);
	return allowed.includes(originHost);
}
