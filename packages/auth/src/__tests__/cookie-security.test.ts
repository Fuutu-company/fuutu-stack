import { describe, expect, it, vi } from "vitest";

// `Secure` must follow the auth URL's protocol, not NODE_ENV: Linux WebKit drops Secure cookies on
// http://localhost, which broke every authenticated E2E page on mobile-safari.
vi.mock("@fuutu/env/saas", () => ({
	env: {
		BETTER_AUTH_URL: "http://localhost:3000",
		BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-12",
		CORS_ORIGIN: "http://localhost:3000",
		NODE_ENV: "production",
		NEXT_PUBLIC_SAAS_URL: undefined,
		FUUTU_DISABLE_RATE_LIMIT: false,
	},
}));

vi.mock("@fuutu/db", () => ({
	getUserByEmail: vi.fn(),
	prismaAuditSink: vi.fn(),
	claimUserCreatedEvent: vi.fn(),
	resetUserCreatedEvent: vi.fn(),
	countOrganizationMembers: vi.fn(),
	getPurchasesByUserId: vi.fn(),
	findPendingInvitation: vi.fn(),
	findPendingInvitationById: vi.fn(),
}));

vi.mock("@fuutu/db/internal/client", () => ({ db: {} }));

vi.mock("@fuutu/payments", () => ({
	createCustomerForUser: vi.fn(),
}));

vi.mock("../lib/email", () => ({ sendEmail: vi.fn() }));

import { auth } from "../index";

describe("auth cookie attributes", () => {
	it("does not force Secure cookies when BETTER_AUTH_URL is http", () => {
		// Must not be pinned: Better Auth derives it from the baseURL protocol.
		const attrs: Record<string, unknown> =
			auth.options.advanced?.defaultCookieAttributes ?? {};
		expect("secure" in attrs && attrs.secure === true).toBe(false);
	});
});
