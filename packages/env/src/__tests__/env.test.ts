import { beforeEach, describe, expect, it, vi } from "vitest";

// Re-imports modules after vi.resetModules(): slow on a busy machine.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

function setRequiredSaasEnv() {
	process.env.DATABASE_URL = "postgresql://localhost:5432/test";
	process.env.BETTER_AUTH_SECRET = "a".repeat(32);
	process.env.BETTER_AUTH_URL = "http://localhost:3000";
	// Required (explicitly 0 or 1) in production.
	process.env.TRUST_PROXY_HEADERS = "0";
}

describe("@fuutu/env/saas", () => {
	const originalEnv = process.env;

	beforeEach(() => {
		vi.resetModules();
		process.env = { ...originalEnv };
		delete process.env.SKIP_ENV_VALIDATION;
	});

	it("validates required env vars successfully", async () => {
		setRequiredSaasEnv();
		process.env.NODE_ENV = "development";

		const { env } = await import("../saas");
		expect(env.DATABASE_URL).toBe("postgresql://localhost:5432/test");
	});

	it("rejects when a required env var is missing", async () => {
		process.env.DATABASE_URL = "postgresql://localhost:5432/test";
		process.env.BETTER_AUTH_URL = "http://localhost:3000";
		delete process.env.BETTER_AUTH_SECRET;

		await expect(import("../saas")).rejects.toThrow();
	});

	it("rejects an invalid required env var", async () => {
		setRequiredSaasEnv();
		process.env.BETTER_AUTH_URL = "not-a-url";

		await expect(import("../saas")).rejects.toThrow();
	});

	it("defaults NODE_ENV to development", async () => {
		setRequiredSaasEnv();
		delete process.env.NODE_ENV;

		const { env } = await import("../saas");
		expect(env.NODE_ENV).toBe("development");
	});

	it("accepts valid NODE_ENV values", async () => {
		const validEnvs = ["development", "production", "test"] as const;
		for (const nodeEnv of validEnvs) {
			vi.resetModules();
			setRequiredSaasEnv();
			process.env.NODE_ENV = nodeEnv;
			const { env } = await import("../saas");
			expect(env.NODE_ENV).toBe(nodeEnv);
		}
	});

	it("defaults CORS_ORIGIN to localhost:3000", async () => {
		setRequiredSaasEnv();
		delete process.env.CORS_ORIGIN;

		const { env } = await import("../saas");
		expect(env.CORS_ORIGIN).toBe("http://localhost:3000");
	});

	it("rejects CORS_ORIGIN='*'", async () => {
		setRequiredSaasEnv();
		process.env.CORS_ORIGIN = "*";

		await expect(import("../saas")).rejects.toThrow();
	});

	it("keeps CORS uncredentialed unless CORS_CREDENTIALS opts in", async () => {
		setRequiredSaasEnv();
		delete process.env.CORS_CREDENTIALS;
		expect((await import("../saas")).env.CORS_CREDENTIALS).toBe(false);

		vi.resetModules();
		process.env.CORS_CREDENTIALS = "1";
		expect((await import("../saas")).env.CORS_CREDENTIALS).toBe(true);
	});

	it("rejects a vague CORS_CREDENTIALS value", async () => {
		setRequiredSaasEnv();
		process.env.CORS_CREDENTIALS = "yes";

		await expect(import("../saas")).rejects.toThrow();
	});

	it("accepts valid AI_PROVIDER enum values", async () => {
		const validProviders = ["google", "openai", "anthropic", "noop"] as const;
		for (const provider of validProviders) {
			vi.resetModules();
			setRequiredSaasEnv();
			process.env.AI_PROVIDER = provider;
			const { env } = await import("../saas");
			expect(env.AI_PROVIDER).toBe(provider);
		}
	});

	it("accepts valid EMAIL_PROVIDER enum values", async () => {
		const validProviders = [
			"console",
			"noop",
			"resend",
			"plunk",
			"nodemailer",
			"postmark",
			"mailgun",
		] as const;
		for (const provider of validProviders) {
			vi.resetModules();
			setRequiredSaasEnv();
			process.env.EMAIL_PROVIDER = provider;
			const { env } = await import("../saas");
			expect(env.EMAIL_PROVIDER).toBe(provider);
		}
	});

	it("accepts a comma-separated LOG_DRAIN list", async () => {
		setRequiredSaasEnv();
		process.env.LOG_DRAIN = "sentry,fs";

		const { env } = await import("../saas");
		expect(env.LOG_DRAIN).toBe("sentry,fs");
	});

	it("accepts a single LOG_DRAIN value", async () => {
		setRequiredSaasEnv();
		process.env.LOG_DRAIN = "memory";

		const { env } = await import("../saas");
		expect(env.LOG_DRAIN).toBe("memory");
	});

	it("rejects unknown LOG_DRAIN entries", async () => {
		setRequiredSaasEnv();
		process.env.LOG_DRAIN = "sentry,bogus";

		await expect(import("../saas")).rejects.toThrow();
	});

	it("enforces the 32-char BETTER_AUTH_SECRET boundary", async () => {
		process.env.DATABASE_URL = "postgresql://localhost:5432/test";
		process.env.BETTER_AUTH_SECRET = "a".repeat(31);
		process.env.BETTER_AUTH_URL = "http://localhost:3000";

		await expect(import("../saas")).rejects.toThrow();

		vi.resetModules();
		setRequiredSaasEnv();

		const { env } = await import("../saas");
		expect(env.BETTER_AUTH_SECRET).toBe("a".repeat(32));
	});

	it("accepts AUDIT_HASH_SECRET only with 32+ characters and distinct from BETTER_AUTH_SECRET", async () => {
		setRequiredSaasEnv();
		process.env.AUDIT_HASH_SECRET = "short";
		await expect(import("../saas")).rejects.toThrow();

		vi.resetModules();
		process.env.AUDIT_HASH_SECRET = process.env.BETTER_AUTH_SECRET;
		await expect(import("../saas")).rejects.toThrow();

		vi.resetModules();
		process.env.AUDIT_HASH_SECRET = "h".repeat(32);
		const { env } = await import("../saas");
		expect(env.AUDIT_HASH_SECRET).toBe("h".repeat(32));
	});

	describe("production hardening", () => {
		const LEAKED_SECRET = "gVq2v3iiw7jd5dggl/z6Vk1iPqUMhMinbKq56R/Z6x8=";
		const STRONG_SECRET = "k3Xv9pQ2mR7tW1yZ4bN8cF6hJ0sL5dG2aE9uI3oP7qM=";

		function setProductionEnv() {
			setRequiredSaasEnv();
			process.env.NODE_ENV = "production";
			process.env.BETTER_AUTH_SECRET = STRONG_SECRET;
			process.env.BETTER_AUTH_URL = "https://app.example.com";
		}

		it("accepts a strong secret and an https app URL", async () => {
			setProductionEnv();
			const { env } = await import("../saas");
			expect(env.BETTER_AUTH_URL).toBe("https://app.example.com");
		});

		it("rejects AI_PROVIDER=mock in production without the E2E flag", async () => {
			setProductionEnv();
			process.env.AI_PROVIDER = "mock";
			delete process.env.FUUTU_E2E_MOCK_AI;
			await expect(import("../saas")).rejects.toThrow();
		});

		// Review P4: the demo image painter is as off-limits as the mock chat.
		it("rejects AI_IMAGE_PROVIDER=mock in production without the E2E flag", async () => {
			setProductionEnv();
			process.env.AI_IMAGE_PROVIDER = "mock";
			delete process.env.FUUTU_E2E_MOCK_AI;
			await expect(import("../saas")).rejects.toThrow();
		});

		it("allows AI_PROVIDER=mock in production for E2E servers (FUUTU_E2E_MOCK_AI=1)", async () => {
			setProductionEnv();
			process.env.AI_PROVIDER = "mock";
			process.env.FUUTU_E2E_MOCK_AI = "1";
			const { env } = await import("../saas");
			expect(env.AI_PROVIDER).toBe("mock");
		});

		it("still allows AI_PROVIDER=mock outside production", async () => {
			setRequiredSaasEnv();
			process.env.NODE_ENV = "development";
			process.env.AI_PROVIDER = "mock";
			delete process.env.FUUTU_E2E_MOCK_AI;
			const { env } = await import("../saas");
			expect(env.AI_PROVIDER).toBe("mock");
		});

		it("rejects the BETTER_AUTH_SECRET once published in .env.example", async () => {
			setProductionEnv();
			process.env.BETTER_AUTH_SECRET = LEAKED_SECRET;
			await expect(import("../saas")).rejects.toThrow();
		});

		it("still accepts the published secret outside production (local dev)", async () => {
			setRequiredSaasEnv();
			process.env.NODE_ENV = "development";
			process.env.BETTER_AUTH_SECRET = LEAKED_SECRET;
			const { env } = await import("../saas");
			expect(env.BETTER_AUTH_SECRET).toBe(LEAKED_SECRET);
		});

		it("rejects a secret that is under 32 chars once whitespace is trimmed", async () => {
			setProductionEnv();
			process.env.BETTER_AUTH_SECRET = `  ${"a".repeat(20)}            `;
			await expect(import("../saas")).rejects.toThrow();
		});

		it("rejects a plain-http BETTER_AUTH_URL on a public host", async () => {
			setProductionEnv();
			process.env.BETTER_AUTH_URL = "http://app.example.com";
			await expect(import("../saas")).rejects.toThrow();
		});

		it("allows plain http on loopback (CI runs next start on localhost)", async () => {
			setProductionEnv();
			process.env.BETTER_AUTH_URL = "http://localhost:3000";
			const { env } = await import("../saas");
			expect(env.BETTER_AUTH_URL).toBe("http://localhost:3000");
		});

		it("defaults CORS_ORIGIN to the app origin instead of localhost", async () => {
			setProductionEnv();
			delete process.env.CORS_ORIGIN;
			const { env } = await import("../saas");
			expect(env.CORS_ORIGIN).toBe("https://app.example.com");
		});

		it("keeps an explicit CORS_ORIGIN", async () => {
			setProductionEnv();
			process.env.CORS_ORIGIN = "https://www.example.com";
			const { env } = await import("../saas");
			expect(env.CORS_ORIGIN).toBe("https://www.example.com");
		});
	});

	it("rejects a CRON_SECRET shorter than 16 chars", async () => {
		setRequiredSaasEnv();
		process.env.CRON_SECRET = "too-short";

		await expect(import("../saas")).rejects.toThrow();
	});

	it("accepts a CRON_SECRET of 16+ chars", async () => {
		setRequiredSaasEnv();
		process.env.CRON_SECRET = "s".repeat(16);

		const { env } = await import("../saas");
		expect(env.CRON_SECRET).toBe("s".repeat(16));
	});

	it("transforms WEBHOOK_ALLOW_PRIVATE_URLS string to boolean", async () => {
		setRequiredSaasEnv();
		process.env.WEBHOOK_ALLOW_PRIVATE_URLS = "1";

		let mod = await import("../saas");
		expect(mod.env.WEBHOOK_ALLOW_PRIVATE_URLS).toBe(true);

		vi.resetModules();
		setRequiredSaasEnv();
		delete process.env.WEBHOOK_ALLOW_PRIVATE_URLS;

		mod = await import("../saas");
		expect(mod.env.WEBHOOK_ALLOW_PRIVATE_URLS).toBeUndefined();
	});

	it("rejects loose boolean words for WEBHOOK_ALLOW_PRIVATE_URLS", async () => {
		for (const value of ["on", "yes", "enabled", "y"]) {
			vi.resetModules();
			setRequiredSaasEnv();
			process.env.WEBHOOK_ALLOW_PRIVATE_URLS = value;
			await expect(import("../saas")).rejects.toThrow();
		}
	});

	it("rejects loose boolean words for FUUTU_DISABLE_RATE_LIMIT", async () => {
		for (const value of ["on", "yes", "enabled", "y"]) {
			vi.resetModules();
			setRequiredSaasEnv();
			process.env.FUUTU_DISABLE_RATE_LIMIT = value;
			await expect(import("../saas")).rejects.toThrow();
		}
	});

	it("accepts explicit boolean values for the dangerous flags", async () => {
		for (const [key, expected] of [
			["1", true],
			["true", true],
			["0", false],
			["false", false],
		] as const) {
			vi.resetModules();
			setRequiredSaasEnv();
			process.env.WEBHOOK_ALLOW_PRIVATE_URLS = key;
			process.env.FUUTU_DISABLE_RATE_LIMIT = key;
			const { env } = await import("../saas");
			expect(env.WEBHOOK_ALLOW_PRIVATE_URLS).toBe(expected);
			expect(env.FUUTU_DISABLE_RATE_LIMIT).toBe(expected);
		}
	});

	it("TRUST_PROXY_HEADERS defaults to false and accepts only explicit flags", async () => {
		setRequiredSaasEnv();
		delete process.env.TRUST_PROXY_HEADERS;
		let mod = await import("../saas");
		expect(mod.env.TRUST_PROXY_HEADERS).toBe(false);

		vi.resetModules();
		setRequiredSaasEnv();
		process.env.TRUST_PROXY_HEADERS = "1";
		mod = await import("../saas");
		expect(mod.env.TRUST_PROXY_HEADERS).toBe(true);

		for (const value of ["on", "yes"]) {
			vi.resetModules();
			setRequiredSaasEnv();
			process.env.TRUST_PROXY_HEADERS = value;
			await expect(import("../saas")).rejects.toThrow();
		}
		delete process.env.TRUST_PROXY_HEADERS;
	});

	it("TRUST_PROXY_HEADERS must be set explicitly in production", async () => {
		setRequiredSaasEnv();
		process.env.NODE_ENV = "production";
		delete process.env.TRUST_PROXY_HEADERS;
		await expect(import("../saas")).rejects.toThrow();

		for (const [value, expected] of [
			["0", false],
			["1", true],
		] as const) {
			vi.resetModules();
			setRequiredSaasEnv();
			process.env.NODE_ENV = "production";
			process.env.TRUST_PROXY_HEADERS = value;
			const { env } = await import("../saas");
			expect(env.TRUST_PROXY_HEADERS).toBe(expected);
		}
		delete process.env.TRUST_PROXY_HEADERS;
	});

	it("TRUSTED_CLIENT_IP_HEADER accepts a header name, lowercased", async () => {
		setRequiredSaasEnv();
		delete process.env.TRUSTED_CLIENT_IP_HEADER;
		let mod = await import("../saas");
		expect(mod.env.TRUSTED_CLIENT_IP_HEADER).toBeUndefined();

		vi.resetModules();
		setRequiredSaasEnv();
		process.env.TRUSTED_CLIENT_IP_HEADER = "CF-Connecting-IP";
		mod = await import("../saas");
		expect(mod.env.TRUSTED_CLIENT_IP_HEADER).toBe("cf-connecting-ip");

		for (const value of [
			"x forwarded",
			"x-ip:1",
			"a".repeat(65),
			// Client-writable, or a list — never a trusted single client IP.
			"X-Forwarded-For",
			"x-real-ip",
			"X-Fuutu-Client-IP",
		]) {
			vi.resetModules();
			setRequiredSaasEnv();
			process.env.TRUSTED_CLIENT_IP_HEADER = value;
			await expect(import("../saas")).rejects.toThrow();
		}
		delete process.env.TRUSTED_CLIENT_IP_HEADER;
	});

	it("FUUTU_ALLOW_SEED accepts only 0 or 1", async () => {
		setRequiredSaasEnv();
		process.env.FUUTU_ALLOW_SEED = "1";
		expect((await import("../saas")).env.FUUTU_ALLOW_SEED).toBe("1");

		vi.resetModules();
		setRequiredSaasEnv();
		process.env.FUUTU_ALLOW_SEED = "yes";
		await expect(import("../saas")).rejects.toThrow();
		delete process.env.FUUTU_ALLOW_SEED;
	});

	it("accepts noop and custom PAYMENTS_PROVIDER values", async () => {
		for (const provider of ["polar", "stripe", "creem", "noop", "custom"]) {
			vi.resetModules();
			setRequiredSaasEnv();
			process.env.PAYMENTS_PROVIDER = provider;
			const { env } = await import("../saas");
			expect(env.PAYMENTS_PROVIDER).toBe(provider);
		}
	});

	it("transforms FUUTU_TELEMETRY_DISABLED string to boolean", async () => {
		setRequiredSaasEnv();
		process.env.FUUTU_TELEMETRY_DISABLED = "1";

		let mod = await import("../saas");
		expect(mod.env.FUUTU_TELEMETRY_DISABLED).toBe(true);

		vi.resetModules();
		setRequiredSaasEnv();
		process.env.FUUTU_TELEMETRY_DISABLED = "0";

		mod = await import("../saas");
		expect(mod.env.FUUTU_TELEMETRY_DISABLED).toBe(false);
	});

	it("accepts case-insensitive FUUTU_TELEMETRY_DISABLED values", async () => {
		setRequiredSaasEnv();
		process.env.FUUTU_TELEMETRY_DISABLED = "TRUE";

		const { env } = await import("../saas");
		expect(env.FUUTU_TELEMETRY_DISABLED).toBe(true);
	});

	it("transforms S3_FORCE_PATH_STYLE string to boolean", async () => {
		setRequiredSaasEnv();
		process.env.S3_FORCE_PATH_STYLE = "true";

		let mod = await import("../saas");
		expect(mod.env.S3_FORCE_PATH_STYLE).toBe(true);

		vi.resetModules();
		setRequiredSaasEnv();
		process.env.S3_FORCE_PATH_STYLE = "false";

		mod = await import("../saas");
		expect(mod.env.S3_FORCE_PATH_STYLE).toBe(false);
	});

	it("validates NEXT_PUBLIC_ANALYTICS_CONSENT_DOMAIN like the public apps", async () => {
		for (const domain of ["example.com", ".example.com", "app.example.com"]) {
			vi.resetModules();
			setRequiredSaasEnv();
			process.env.NEXT_PUBLIC_ANALYTICS_CONSENT_DOMAIN = domain;
			const { env } = await import("../saas");
			expect(env.NEXT_PUBLIC_ANALYTICS_CONSENT_DOMAIN).toBe(domain);
		}
		for (const domain of [
			"http://example.com",
			"example.com/path",
			"-bad.com",
			"bad-.com",
			"..example.com",
			"exa mple.com",
		]) {
			vi.resetModules();
			setRequiredSaasEnv();
			process.env.NEXT_PUBLIC_ANALYTICS_CONSENT_DOMAIN = domain;
			await expect(import("../saas")).rejects.toThrow();
		}
	});

	it("skips validation when SKIP_ENV_VALIDATION is set", async () => {
		delete process.env.DATABASE_URL;
		delete process.env.BETTER_AUTH_SECRET;
		delete process.env.BETTER_AUTH_URL;
		process.env.SKIP_ENV_VALIDATION = "1";

		const { env } = await import("../saas");
		expect(env).toBeDefined();
	});
});

describe("@fuutu/env/marketing", () => {
	const originalEnv = process.env;

	beforeEach(() => {
		vi.resetModules();
		process.env = { ...originalEnv };
	});

	it("validates with no required server env vars", async () => {
		const { env } = await import("../marketing");
		expect(env).toBeDefined();
	});

	it("accepts valid NEXT_PUBLIC_* URLs", async () => {
		process.env.NEXT_PUBLIC_MARKETING_URL = "https://example.com";
		process.env.NEXT_PUBLIC_SAAS_URL = "https://app.example.com";
		process.env.NEXT_PUBLIC_DOCS_URL = "https://docs.example.com";

		const { env } = await import("../marketing");
		expect(env.NEXT_PUBLIC_MARKETING_URL).toBe("https://example.com");
	});

	it("rejects an invalid NEXT_PUBLIC_* URL", async () => {
		process.env.NEXT_PUBLIC_MARKETING_URL = "not-a-url";

		await expect(import("../marketing")).rejects.toThrow();
	});

	it("accepts valid analytics provider enum values", async () => {
		const validProviders = [
			"umami",
			"plausible",
			"pirsch",
			"mixpanel",
			"ga4",
			"noop",
		] as const;
		for (const provider of validProviders) {
			vi.resetModules();
			process.env.NEXT_PUBLIC_ANALYTICS_PROVIDER = provider;
			const { env } = await import("../marketing");
			expect(env.NEXT_PUBLIC_ANALYTICS_PROVIDER).toBe(provider);
		}
	});

	it("accepts bare and leading-dot consent cookie domains", async () => {
		for (const domain of ["example.com", ".example.com", "app.example.com"]) {
			vi.resetModules();
			process.env.NEXT_PUBLIC_ANALYTICS_CONSENT_DOMAIN = domain;
			const { env } = await import("../marketing");
			expect(env.NEXT_PUBLIC_ANALYTICS_CONSENT_DOMAIN).toBe(domain);
		}
	});

	it("rejects an invalid consent cookie domain", async () => {
		for (const domain of [
			"http://example.com",
			"example.com/path",
			"-bad.com",
			"bad-.com",
			"..example.com",
			"exa mple.com",
		]) {
			vi.resetModules();
			process.env.NEXT_PUBLIC_ANALYTICS_CONSENT_DOMAIN = domain;
			await expect(import("../marketing")).rejects.toThrow();
		}
	});

	it("treats an empty consent cookie domain as unset", async () => {
		process.env.NEXT_PUBLIC_ANALYTICS_CONSENT_DOMAIN = "";

		const { env } = await import("../marketing");
		expect(env.NEXT_PUBLIC_ANALYTICS_CONSENT_DOMAIN).toBeUndefined();
	});

	it("allows all client vars to be optional", async () => {
		delete process.env.NEXT_PUBLIC_MARKETING_URL;
		delete process.env.NEXT_PUBLIC_SAAS_URL;
		delete process.env.NEXT_PUBLIC_DOCS_URL;
		delete process.env.NEXT_PUBLIC_ANALYTICS_PROVIDER;
		delete process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID;
		delete process.env.NEXT_PUBLIC_UMAMI_SCRIPT_URL;

		const { env } = await import("../marketing");
		expect(env.NEXT_PUBLIC_ANALYTICS_PROVIDER).toBeUndefined();
	});
});

describe("@fuutu/env/docs", () => {
	const originalEnv = process.env;

	beforeEach(() => {
		vi.resetModules();
		process.env = { ...originalEnv };
	});

	it("validates with no required server env vars", async () => {
		const { env } = await import("../docs");
		expect(env).toBeDefined();
		expect("DATABASE_URL" in env).toBe(false);
	});

	it("roundtrips NEXT_PUBLIC_DOCS_URL", async () => {
		process.env.NEXT_PUBLIC_DOCS_URL = "https://docs.example.com";

		const { env } = await import("../docs");
		expect(env.NEXT_PUBLIC_DOCS_URL).toBe("https://docs.example.com");
	});

	it("TRUST_PROXY_HEADERS (search rate limit) defaults to false", async () => {
		delete process.env.TRUST_PROXY_HEADERS;
		expect((await import("../docs")).env.TRUST_PROXY_HEADERS).toBe(false);
		vi.resetModules();
		process.env.TRUST_PROXY_HEADERS = "1";
		expect((await import("../docs")).env.TRUST_PROXY_HEADERS).toBe(true);
	});
});
