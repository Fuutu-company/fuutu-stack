/**
 * Better Auth would trust a client-sent `X-Forwarded-For`, letting sign-in limits be dodged with a fake
 * IP per request. It reads only `CLIENT_IP_HEADER`, which the API sets from `getClientIp()`.
 */
export const CLIENT_IP_HEADER = "x-fuutu-client-ip";

export const authIpAddressOptions = {
	ipAddressHeaders: [CLIENT_IP_HEADER],
};

/**
 * `request` with `CLIENT_IP_HEADER` set (removed when null). Not `new Request(request, init)`: it cannot
 * read the private state of Next.js's request wrapper.
 */
export function withClientIp(
	request: Request,
	clientIp: string | null,
): Request {
	const headers = new Headers(request.headers);
	headers.delete(CLIENT_IP_HEADER);
	if (clientIp) headers.set(CLIENT_IP_HEADER, clientIp);
	const hasBody = request.method !== "GET" && request.method !== "HEAD";
	const init: RequestInit & { duplex?: "half" } = {
		method: request.method,
		headers,
		signal: request.signal,
		...(hasBody ? { body: request.body, duplex: "half" } : {}),
	};
	return new Request(request.url, init);
}
