import { describe, expect, it, vi } from "vitest";

// `SKIP_ENV_VALIDATION=1` image builds import this without BETTER_AUTH_URL; loading must not throw.
vi.mock("@fuutu/env/saas", () => ({ env: {} }));
vi.mock("better-auth/oauth2", () => ({ verifyBearerToken: vi.fn() }));

describe("mcp-oauth without BETTER_AUTH_URL (image build)", () => {
	it("loads and keeps MCP OAuth off", async () => {
		const { mcpOAuth } = await import("../mcp-oauth");
		expect(mcpOAuth.active).toBe(false);
	});
});
