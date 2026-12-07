export const LOCAL_HOSTS = ["localhost", "127.0.0.1", "::1", "[::1]"];

/** Inside a deployed compose stack this is the production DB, so it is local only with `FUUTU_ALLOW_SEED=1`. */
export const COMPOSE_DB_HOST = "postgres";

export function assertLocalHost(
	value: string,
	what: string,
	options: { allowComposeHost?: boolean } = {},
): URL {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new Error(`Refusing to seed: the ${what} is not a valid URL.`);
	}
	const local =
		LOCAL_HOSTS.includes(url.hostname) ||
		(options.allowComposeHost === true && url.hostname === COMPOSE_DB_HOST);
	if (!local) {
		throw new Error(
			`Refusing to seed against a non-local ${what} (${url.hostname}).`,
		);
	}
	return url;
}
