import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

/**
 * The chat's "out of credits" alert: "Top up credits" leads to the org's
 * credits only for a viewer who may open them. A plain org member uses
 * the app and never configures the org (owner decision 2026-12-06), so
 * their chat gets no link — the alert says the limit is reached.
 */

const SAAS = join(import.meta.dirname, "../../../../apps/saas");
const resolveFromApp = createRequire(join(SAAS, "package.json")).resolve;

// The AI config reads the env; this test is about the credits link only.
vi.doMock(resolveFromApp("@fuutu/ai/config"), () => ({
	aiConfig: {
		chatModels: [],
		chatCapabilities: [],
		chatAttachmentTypes: [],
		chatMaxAttachmentBytes: 0,
	},
}));

const { chatSettings } = await import(
	"../../../../apps/saas/src/modules/app/chat/lib/chat-settings"
);

describe("chat settings — where to top up credits", () => {
	it("an org chat links the org's credits for those who manage them", () => {
		expect(chatSettings("acme", { canOpenOrgCredits: true }).creditsHref).toBe(
			"/organizations/acme/settings/credits",
		);
	});

	it("an org chat has no top-up link for a plain member", () => {
		expect(
			chatSettings("acme", { canOpenOrgCredits: false }).creditsHref,
		).toBeNull();
	});

	it("the personal chat links the personal credits", () => {
		expect(chatSettings().creditsHref).toBe("/settings/credits");
	});
});
