import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

/**
 * In `next dev` the trigger can arrive as a lazy element (React Flight); `cloneElement` on it took the whole
 * marketing site to 500. `@fuutu/analytics/consent` is mocked: its cold transform outran CI's 5 s timeout.
 */

const consent = vi.hoisted(() => ({ openConsentBanner: vi.fn() }));
vi.mock("../../../analytics/src/consent.tsx", () => consent);

const ROOT = join(import.meta.dirname, "../../../..");
const MARKETING = join(ROOT, "apps/marketing");
const requireFromMarketing = createRequire(join(MARKETING, "package.json"));
type El = { type: unknown; props: Record<string, unknown> };
const { createElement } = requireFromMarketing("react") as {
	createElement: (type: unknown, props: unknown, ...children: unknown[]) => El;
};
const { renderToStaticMarkup } = requireFromMarketing("react-dom/server") as {
	renderToStaticMarkup: (element: El) => string;
};

async function loadAction() {
	// Non-literal path: a `.tsx` module this package's tsc must not follow.
	const mod = (await import(
		/* @vite-ignore */ join(
			MARKETING,
			"src/modules/marketing/components/privacy-settings-action.tsx",
		)
	)) as { PrivacySettingsAction: unknown };
	return mod.PrivacySettingsAction;
}

const button = () =>
	createElement("button", { type: "button" }, "Privacy settings");

/** A resolved lazy element, the shape React Flight hands client components in dev. */
const lazy = (element: El) => ({
	$$typeof: Symbol.for("react.lazy"),
	// A settled thenable: `use()` reads `status` / `value` synchronously.
	_payload: Object.assign(Promise.resolve(element), {
		status: "fulfilled",
		value: element,
	}),
	_init: (payload: { value: El }) => payload.value,
});

describe("marketing PrivacySettingsAction", () => {
	it("renders a plain trigger", async () => {
		const Action = await loadAction();
		expect(
			renderToStaticMarkup(createElement(Action, { trigger: button() })),
		).toBe('<button type="button">Privacy settings</button>');
	});

	it("the trigger's click reopens the consent banner", async () => {
		const Action = await loadAction();
		const Probe = (props: { onClick?: () => void }) => {
			props.onClick?.();
			return createElement("button", { type: "button" }, "Privacy settings");
		};
		consent.openConsentBanner.mockClear();
		renderToStaticMarkup(
			createElement(Action, { trigger: createElement(Probe, {}) }),
		);
		expect(consent.openConsentBanner).toHaveBeenCalledOnce();
	});

	it("renders a lazy trigger (next dev)", async () => {
		const Action = await loadAction();
		expect(
			renderToStaticMarkup(createElement(Action, { trigger: lazy(button()) })),
		).toBe('<button type="button">Privacy settings</button>');
	});
});
