/** Plain module: safe in server and client components. */
export const PREVIEW_STATES = [
	"default",
	"hover",
	"focus",
	"active",
	"disabled",
	"invalid",
] as const;

export type PreviewState = (typeof PREVIEW_STATES)[number];

const PINNED = {
	hover: "hover",
	focus: "focus focus-visible",
	active: "active",
} as const;

type PreviewProps = {
	"data-preview"?: string;
	disabled?: boolean;
	"aria-invalid"?: true;
};

/** Hover, focus and active via `data-preview`; disabled and invalid via the real attributes. */
export function previewProps(state: PreviewState): PreviewProps {
	switch (state) {
		case "hover":
		case "focus":
		case "active":
			return { "data-preview": PINNED[state] };
		case "disabled":
			return { disabled: true };
		case "invalid":
			return { "aria-invalid": true };
		default:
			return {};
	}
}
