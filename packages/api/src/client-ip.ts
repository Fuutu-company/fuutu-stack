import { isIP } from "node:net";
import { apiConfig } from "./config";

/**
 * Client IP for rate limiting, or `null` when untrusted. Forwarding headers are read only with
 * `trustProxyHeaders`; only the right-most `X-Forwarded-For` entry can't be forged by the client.
 */
export function getClientIp(
	headers: Headers,
	trustProxyHeaders: boolean = apiConfig.rateLimit.trustProxyHeaders,
	clientIpHeader: string | undefined = apiConfig.rateLimit.clientIpHeader,
): string | null {
	if (!trustProxyHeaders) return null;
	// One IP only: a list or a client-chosen string (origin reachable without the CDN) falls back.
	const fromEdge = oneIp(clientIpHeader && headers.get(clientIpHeader));
	if (fromEdge) return fromEdge;
	const forwarded = headers
		.get("x-forwarded-for")
		?.split(",")
		.map((entry) => entry.trim())
		.filter(Boolean)
		.at(-1);
	return oneIp(forwarded) ?? oneIp(headers.get("x-real-ip"));
}

function oneIp(value: string | null | undefined): string | null {
	const trimmed = value?.trim();
	return trimmed && isIP(trimmed) !== 0 ? trimmed : null;
}
