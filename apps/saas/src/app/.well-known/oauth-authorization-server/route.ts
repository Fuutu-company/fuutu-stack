import { authorizationServerMetadata } from "@fuutu/auth/mcp-oauth-metadata";

/** RFC 8414 metadata; outside `/api` because the issuer is the app origin. */
export function GET(request: Request) {
	return authorizationServerMetadata(request);
}
