import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
	createOrgRoleResolver,
	ORG_ROLE_HIERARCHY,
	orgCan,
	PERMISSIONS,
} from "../../../rbac/src/index";

/**
 * "Who may buy" on the org credits page: seeing the credits section
 * (`ORG_SETTINGS.CREDITS`) and buying credits (`PAYMENT.CREATE`, checked
 * by topupCheckout.create) are separate permissions. Every kit role that
 * sees the section may buy, so with kit roles the "no permission" dialog
 * never shows; a custom org role (`app-org-roles.ts`) that only reads
 * credits — the recipe's billing staff — gets the button and a dialog
 * that says who can buy instead of the packages.
 */

const SAAS = join(import.meta.dirname, "../../../../apps/saas");

const h = vi.hoisted(() => {
	const { createRequire } =
		require("node:module") as typeof import("node:module");
	const { join } = require("node:path") as typeof import("node:path");
	const react = createRequire(
		join(__dirname, "../../../../apps/saas/package.json"),
	)("react") as {
		createElement: (
			type: unknown,
			props: unknown,
			...children: unknown[]
		) => unknown;
	};
	const tag =
		(name: string) =>
		({
			children,
			"data-testid": testId,
		}: {
			children?: unknown;
			"data-testid"?: string;
		}) =>
			react.createElement(name, { "data-testid": testId }, children);
	// The dialog's bare imports resolve from the app, not from this package.
	const dep = (name: string) =>
		join(__dirname, "../../../../apps/saas/node_modules", name);
	return { createElement: react.createElement, tag, dep };
});

vi.mock(h.dep("next-intl"), () => ({
	useTranslations: () =>
		Object.assign((key: string) => key, { has: () => false }),
	useLocale: () => "en",
}));
// Dialog parts render their content inline (open), so the markup shows
// what a click on "Buy more credits" reveals.
vi.mock(h.dep("@fuutu/ui"), () => ({
	Badge: h.tag("span"),
	Button: h.tag("button"),
	Dialog: h.tag("div"),
	DialogContent: h.tag("section"),
	DialogDescription: h.tag("p"),
	DialogHeader: h.tag("header"),
	DialogTitle: h.tag("h2"),
	DialogTrigger: h.tag("div"),
}));
vi.mock(h.dep("@fuutu/logs"), () => ({
	createLogger: () => ({ error() {}, warn() {}, info() {} }),
}));
vi.mock("@/lib/api-error", () => ({ paymentsErrorKey: () => null }));
vi.mock("@/lib/use-impersonating", () => ({ useImpersonating: () => false }));
vi.mock("@/modules/app/components/impersonation-notice", () => ({
	ImpersonationNotice: () => null,
}));
vi.mock("@/utils/orpc", () => ({ orpc: {} }));
vi.mock(
	"../../../../apps/saas/src/modules/app/credits/use-topup-return",
	() => ({ topupSuccessUrl: () => "/ok", topupCancelUrl: () => "/cancel" }),
);

const sections = await import(
	"../../../../apps/saas/src/modules/app/organizations/settings-sections"
);

const requireFromSaas = createRequire(join(SAAS, "package.json"));
const { renderToStaticMarkup } = requireFromSaas("react-dom/server") as {
	renderToStaticMarkup: (element: unknown) => string;
};
// Non-literal path: the dialog is `.tsx` this package's tsc must not follow.
const { TopUpDialog } = (await import(
	/* @vite-ignore */ join(SAAS, "src/modules/app/credits/topup-dialog.tsx")
)) as { TopUpDialog: (props: Record<string, unknown>) => unknown };

const PACKAGES = [
	{
		id: "ai_tokens_small",
		meterKey: "ai_tokens",
		amount: 100_000,
		displayPrice: "$5",
		popular: false,
	},
];

const render = (canPurchase: boolean) =>
	renderToStaticMarkup(
		h.createElement(TopUpDialog, {
			meterKey: "ai_tokens",
			meterLabel: "AI Tokens",
			packages: PACKAGES,
			organizationId: "org-1",
			canPurchase,
		}),
	);

// The recipe's example role: billing staff read billing and credits.
const fixture = createOrgRoleResolver({
	billing: {
		base: "member",
		grants: [
			PERMISSIONS.ORG_SETTINGS.BILLING,
			PERMISSIONS.PAYMENT.VIEW,
			PERMISSIONS.ORG_SETTINGS.CREDITS,
			PERMISSIONS.CREDIT.VIEW,
		],
	},
});

describe("who may buy org credits", () => {
	it.each(ORG_ROLE_HIERARCHY)(
		"kit role %s: sees the credits section only together with buying",
		(role) => {
			const can = (p: Parameters<typeof orgCan>[1]) => orgCan(role, p);
			if (sections.isOrgSettingsSectionPermitted("credits", can)) {
				expect(can(PERMISSIONS.PAYMENT.CREATE)).toBe(true);
			}
		},
	);

	it("a custom role that reads credits sees the section but may not buy", () => {
		const can = (p: Parameters<typeof orgCan>[1]) => fixture.can("billing", p);
		expect(sections.isOrgSettingsSectionPermitted("credits", can)).toBe(true);
		expect(can(PERMISSIONS.CREDIT.VIEW)).toBe(true);
		// The view passes exactly this as `canPurchase`.
		expect(can(PERMISSIONS.PAYMENT.CREATE)).toBe(false);
	});

	it("without the permission the dialog says who can buy, no packages", () => {
		const html = render(false);
		expect(html).toContain("buyMore");
		expect(html).toContain('data-testid="topup-no-permission"');
		expect(html).toContain("topup.noPermission");
		expect(html).not.toContain('data-testid="topup-packages"');
		expect(html).not.toContain("$5");
	});

	it("with the permission the dialog lists the packages", () => {
		const html = render(true);
		expect(html).toContain('data-testid="topup-packages"');
		expect(html).toContain("$5");
		expect(html).not.toContain("topup-no-permission");
	});
});
