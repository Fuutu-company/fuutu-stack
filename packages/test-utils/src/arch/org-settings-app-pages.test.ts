import { describe, expect, it, vi } from "vitest";

// An app page that replaces a kit settings section takes that section's route gate, as in the nav.
vi.mock("../../../../apps/saas/src/app-navigation", () => ({
	appOrgSettingsNavItems: [
		{ titleKey: "keys", segment: "keys", replaces: "apiKeys" },
		{
			titleKey: "projects",
			segment: "projects",
			permission: "update:organization",
		},
		{
			titleKey: "ownKeys",
			segment: "own-keys",
			replaces: "webhooks",
			permission: "view:webhook",
		},
	],
	appAccountNavItems: [],
	appAdminNavItems: [],
	appBreadcrumbLabels: {},
}));

const { orgSettingsGateForPath } = await import(
	"../../../../apps/saas/src/modules/app/organizations/settings-sections"
);

describe("org settings gate — app pages", () => {
	it("gates a replacement without its own permission like the replaced section", () => {
		expect(
			orgSettingsGateForPath("/organizations/acme/settings/keys")?.section?.key,
		).toBe("apiKeys");
	});

	it("leaves app pages with their own permission to their page guard", () => {
		expect(
			orgSettingsGateForPath("/organizations/acme/settings/projects"),
		).toBeNull();
		expect(
			orgSettingsGateForPath("/organizations/acme/settings/own-keys"),
		).toBeNull();
	});

	it("keeps kit sections and unknown pages as before", () => {
		expect(
			orgSettingsGateForPath("/organizations/acme/settings/api-keys")?.section
				?.key,
		).toBe("apiKeys");
		expect(
			orgSettingsGateForPath("/organizations/acme/settings/my-app-page"),
		).toBeNull();
	});
});
