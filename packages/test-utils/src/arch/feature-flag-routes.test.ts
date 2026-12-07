import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `config.features` flags gate the module's routes too. The `(app)` layout checks before any
 * `loading.tsx` streams (a real 404, not a soft one with 200); each page checks for client navigations.
 */

const SAAS = join(import.meta.dirname, "../../../../apps/saas/src");
const read = (file: string) => readFileSync(join(SAAS, file), "utf8");

const flags = vi.hoisted(() => ({
	aiChat: true,
	crm: true,
	designSystem: true,
	webhooks: true,
	organizationsMode: "on" as "off" | "on" | "forced",
}));

vi.mock("@fuutu/config", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@fuutu/config")>();
	return {
		...actual,
		config: {
			...actual.config,
			features: new Proxy(actual.config.features, {
				get: (target, prop, receiver) =>
					prop in flags
						? flags[prop as keyof typeof flags]
						: Reflect.get(target, prop, receiver),
			}),
		},
	};
});

// Resolved from the app — this package does not depend on @fuutu/payments.
const { paymentsConfig } = (await import(
	createRequire(join(SAAS, "../package.json")).resolve("@fuutu/payments/config")
)) as typeof import("../../../payments/src/config");
const { disabledFeatureForPath } = await import(
	"../../../../apps/saas/src/lib/feature-routes"
);

// Kit default; an app may ship it off.
const creditsEnabled = true;
paymentsConfig.creditsEnabled = creditsEnabled;
const billingAttachedTo = paymentsConfig.billingAttachedTo;
beforeEach(() => {
	paymentsConfig.billingAttachedTo = "user";
});
afterEach(() => {
	flags.aiChat = true;
	flags.crm = true;
	flags.designSystem = true;
	flags.webhooks = true;
	flags.organizationsMode = "on";
	paymentsConfig.creditsEnabled = creditsEnabled;
	paymentsConfig.billingAttachedTo = billingAttachedTo;
});

const off = (
	feature:
		| "aiChat"
		| "crm"
		| "designSystem"
		| "webhooks"
		| "credits"
		| "personalBilling",
) => {
	if (feature === "credits") paymentsConfig.creditsEnabled = false;
	else if (feature === "personalBilling") {
		paymentsConfig.billingAttachedTo = "organization";
	} else flags[feature] = false;
};

const ROUTES = {
	aiChat: ["/chat", "/organizations/acme/chat", "/organizations/acme/chat/x"],
	crm: ["/crm", "/organizations/acme/crm"],
	credits: ["/settings/credits", "/organizations/acme/settings/credits"],
	designSystem: ["/design"],
	webhooks: [
		"/organizations/acme/settings/webhooks",
		"/organizations/acme/settings/webhooks/x",
	],
	personalBilling: ["/settings/billing"],
} as const;

describe("disabledFeatureForPath", () => {
	for (const [feature, paths] of Object.entries(ROUTES) as [
		keyof typeof ROUTES,
		readonly string[],
	][]) {
		it(`maps the ${feature} routes to the flag only while it is off`, () => {
			for (const path of paths) {
				expect(disabledFeatureForPath(path), path).toBeNull();
			}
			off(feature);
			for (const path of paths) {
				expect(disabledFeatureForPath(path), path).toBe(feature);
			}
		});
	}

	it("never matches other routes, even with every flag off", () => {
		for (const feature of Object.keys(ROUTES) as (keyof typeof ROUTES)[]) {
			off(feature);
		}
		for (const path of [
			"/",
			"/dashboard",
			"/chatter",
			"/crm-export",
			"/designs",
			"/settings",
			"/settings/billing-export",
			"/settings/api-keys",
			"/organizations/acme/dashboard",
			"/organizations/acme/settings/billing",
			"/organizations/acme/settings/webhooks-archive",
			"/organizations/acme/settings/credits-report",
			"/organizations/chat",
			"/notifications",
		]) {
			expect(disabledFeatureForPath(path), path).toBeNull();
		}
	});
});

describe("disabledFeatureForPath — personal credits in forced organizations mode", () => {
	it("404s /settings/credits, the org credits page stays", () => {
		flags.organizationsMode = "forced";
		expect(disabledFeatureForPath("/settings/credits")).toBe("personalCredits");
		expect(
			disabledFeatureForPath("/organizations/acme/settings/credits"),
		).toBeNull();
		expect(disabledFeatureForPath("/settings")).toBeNull();
	});

	it("keeps /settings/credits with organizations on", () => {
		expect(disabledFeatureForPath("/settings/credits")).toBeNull();
	});
});

describe("disabledFeatureForPath — org-scoped and personal-only routes", () => {
	it("/organizations/acme/settings/webhooks is a disabled path when webhooks is off", () => {
		off("webhooks");
		expect(
			disabledFeatureForPath("/organizations/acme/settings/webhooks"),
		).toBe("webhooks");
		expect(
			disabledFeatureForPath("/organizations/acme/settings/members"),
		).toBeNull();
	});

	it("/settings/billing is disabled while billing is org-attached, org billing stays reachable", () => {
		paymentsConfig.billingAttachedTo = "organization";
		expect(disabledFeatureForPath("/settings/billing")).toBe("personalBilling");
		expect(
			disabledFeatureForPath("/organizations/acme/settings/billing"),
		).toBeNull();
		paymentsConfig.billingAttachedTo = "user";
		expect(disabledFeatureForPath("/settings/billing")).toBeNull();
	});
});

describe("route guards in the pages", () => {
	it("the (app) layout 404s a disabled module's route before rendering", () => {
		const layout = read("app/(app)/layout.tsx");
		expect(layout).toMatch(/await notFoundIfFeatureOff\(\);/);
		// Before the auth gates' redirects and before any children render.
		expect(layout.indexOf("await notFoundIfFeatureOff();")).toBeLessThan(
			layout.indexOf("await requireOnboarded();"),
		);
	});

	const PAGES: Record<string, RegExp> = {
		"app/(app)/(org-required)/chat/page.tsx":
			/if \(!config\.features\.aiChat\) notFound\(\);/,
		"app/(app)/organizations/[slug]/chat/page.tsx":
			/if \(!config\.features\.aiChat\) notFound\(\);/,
		"app/(app)/(org-required)/crm/page.tsx":
			/if \(!config\.features\.crm\) notFound\(\);/,
		"app/(app)/organizations/[slug]/crm/page.tsx":
			/if \(!config\.features\.crm\) notFound\(\);/,
		"app/(app)/settings/credits/page.tsx":
			/if \(!personalCreditsEnabled\(\)\) notFound\(\);/,
		"app/(app)/organizations/[slug]/settings/credits/page.tsx":
			/if \(!paymentsConfig\.creditsEnabled\) notFound\(\);/,
		"app/(app)/(org-required)/design/page.tsx":
			/if \(!config\.features\.designSystem\) notFound\(\);/,
		"app/(app)/organizations/[slug]/settings/webhooks/page.tsx":
			/if \(!config\.features\.webhooks\) notFound\(\);/,
		"app/(app)/settings/billing/page.tsx":
			/if \(paymentsConfig\.billingAttachedTo !== "user"\) notFound\(\);/,
	};

	for (const [page, guard] of Object.entries(PAGES)) {
		it(`${page} calls notFound() on its flag`, () => {
			expect(read(page)).toMatch(guard);
		});
	}
});
