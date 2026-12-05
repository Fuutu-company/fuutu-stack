import { readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { authConfig } from "../../../auth/src/config";
import {
	createOrgRoleResolver,
	ORG_ROLE_HIERARCHY,
	orgCan,
	orgRoles,
	PERMISSIONS,
} from "../../../rbac/src/index";

/**
 * Org settings: "visible ⇒ permitted". The settings nav and the route
 * guard read one registry (`settings-sections.ts`); a role may only see a
 * section whose read permissions (`requires`) it holds, so no member is
 * shown a page whose data the API refuses them. Behavioural: runs the real
 * registry, nav builder and policy — no source regex.
 */

const SAAS = join(import.meta.dirname, "../../../../apps/saas/src");

// The shipped app nav file may hold app items — this test is about kit sections.
vi.mock("../../../../apps/saas/src/app-navigation", () => ({
	appOrgSettingsNavItems: [],
	appAccountNavItems: [],
	appAdminNavItems: [],
	appBreadcrumbLabels: {},
}));

const flags = vi.hoisted(() => ({ webhooks: true }));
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

const sections = await import(
	"../../../../apps/saas/src/modules/app/organizations/settings-sections"
);
const nav = await import(
	"../../../../apps/saas/src/modules/app/components/nav-config"
);

/** Every role string Better Auth may store: kit roles and the app's roles. */
const ROLES = [
	...ORG_ROLE_HIERARCHY,
	...orgRoles().roleNames(),
	"admin,member",
	"owner,admin",
	"unknown",
];

const canFor = (role: string) => (permission: Parameters<typeof orgCan>[1]) =>
	orgCan(role, permission);

beforeEach(() => {
	flags.webhooks = true;
});

describe("org settings — visible ⇒ permitted", () => {
	it.each(ROLES)(
		"role %s holds every permission a visible section reads",
		(role) => {
			const can = canFor(role);
			for (const section of sections.ORG_SETTINGS_SECTIONS) {
				if (!sections.isOrgSettingsSectionPermitted(section.key, can)) continue;
				for (const permission of section.requires) {
					expect(
						can(permission),
						`${role} sees "${section.key}" but lacks ${permission}`,
					).toBe(true);
				}
			}
		},
	);

	it("still holds with the member directory switched on", () => {
		const original = authConfig.organizations.memberDirectory;
		(authConfig.organizations as { memberDirectory: boolean }).memberDirectory =
			true;
		try {
			for (const role of ROLES) {
				const can = canFor(role);
				expect(sections.isOrgSettingsSectionPermitted("members", can)).toBe(
					true,
				);
				for (const permission of sections.orgSettingsSection("members")
					.requires) {
					expect(can(permission)).toBe(true);
				}
			}
		} finally {
			(
				authConfig.organizations as { memberDirectory: boolean }
			).memberDirectory = original;
		}
	});

	it("every section but My membership is gated by a view permission", () => {
		for (const section of sections.ORG_SETTINGS_SECTIONS) {
			if (section.key === "membership") {
				expect(section.view).toBeUndefined();
			} else {
				expect(section.view, section.key).toBeDefined();
			}
		}
	});

	it("a plain member sees My membership only", () => {
		expect(
			sections.visibleOrgSettingsSections(canFor("member")).map((s) => s.key),
		).toEqual(["membership"]);
	});
});

describe("org settings — nav and guard agree", () => {
	it.each(ROLES)(
		"nav lists exactly the sections the guard admits (%s)",
		(role) => {
			const can = canFor(role);
			const navKeys = nav
				.getOrgSettingsItems("acme", true, can)
				.map((item) => item.titleKey);
			const guardKeys = sections
				.visibleOrgSettingsSections(can)
				.map((s) => s.key);
			expect(navKeys).toEqual(guardKeys);
		},
	);

	it("a switched-off section leaves both (webhooks flag)", () => {
		flags.webhooks = false;
		const can = canFor("owner");
		expect(
			nav.getOrgSettingsItems("acme", true, can).map((i) => i.titleKey),
		).not.toContain("webhooks");
		expect(sections.canSeeOrgSettingsSection("webhooks", can)).toBe(false);
	});

	it("maps a settings path to its section; unknown segments to none", () => {
		expect(
			sections.orgSettingsSectionForPath(
				"/organizations/acme/settings/api-keys",
			)?.key,
		).toBe("apiKeys");
		expect(
			sections.orgSettingsSectionForPath(
				"/organizations/acme/settings/webhooks/abc",
			)?.key,
		).toBe("webhooks");
		expect(
			sections.orgSettingsSectionForPath(
				"/organizations/acme/settings/my-page",
			),
		).toBeNull();
		expect(sections.orgSettingsSectionForPath("/settings/api-keys")).toBeNull();
	});
});

describe("org settings — every kit settings route is in the registry", () => {
	it("each directory under organizations/[slug]/settings has a section", () => {
		const dir = join(SAAS, "app/(app)/organizations/[slug]/settings");
		const segments = readdirSync(dir, { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map((entry) => entry.name);
		const known = new Set(sections.ORG_SETTINGS_SECTIONS.map((s) => s.segment));
		for (const segment of segments) {
			expect(known.has(segment), `settings/${segment} has no section`).toBe(
				true,
			);
		}
	});
});

describe("org settings — app org roles (fixture)", () => {
	// The recipe's example role: billing staff.
	const fixture = createOrgRoleResolver({
		billing: {
			base: "member",
			grants: [
				PERMISSIONS.ORG_SETTINGS.BILLING,
				PERMISSIONS.PAYMENT.VIEW,
				PERMISSIONS.ORG_SETTINGS.CREDITS,
			],
		},
		// Broken on purpose: the section's view without what it reads.
		broken: { base: "member", grants: [PERMISSIONS.ORG_SETTINGS.WEBHOOKS] },
	});
	const canAs = (role: string) => (permission: Parameters<typeof orgCan>[1]) =>
		fixture.can(role, permission);

	it("a grant opens its section in nav and guard alike", () => {
		const can = canAs("billing");
		expect(sections.isOrgSettingsSectionPermitted("billing", can)).toBe(true);
		expect(sections.isOrgSettingsSectionPermitted("general", can)).toBe(false);
		const navKeys = nav
			.getOrgSettingsItems("acme", true, can)
			.map((item) => item.titleKey);
		expect(navKeys).toEqual(
			sections.visibleOrgSettingsSections(can).map((s) => s.key),
		);
		expect(navKeys).toContain("billing");
	});

	it("the billing recipe holds everything its sections read", () => {
		const can = canAs("billing");
		for (const section of sections.ORG_SETTINGS_SECTIONS) {
			if (!sections.isOrgSettingsSectionPermitted(section.key, can)) continue;
			for (const permission of section.requires) {
				expect(can(permission), `${section.key}: ${permission}`).toBe(true);
			}
		}
	});

	it("the check catches a role granted a view without what it reads", () => {
		const can = canAs("broken");
		const gaps = sections.ORG_SETTINGS_SECTIONS.filter(
			(section) =>
				sections.isOrgSettingsSectionPermitted(section.key, can) &&
				section.requires.some((permission) => !can(permission)),
		).map((section) => section.key);
		expect(gaps).toEqual(["webhooks"]);
	});
});
