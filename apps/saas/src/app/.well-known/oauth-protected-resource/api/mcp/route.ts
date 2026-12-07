import { protectedResourceMetadata } from "@fuutu/auth/mcp-oauth-metadata";

/** RFC 9728 metadata at the path-suffixed location MCP clients derive. */
export function GET(request: Request) {
	return protectedResourceMetadata(request);
}
