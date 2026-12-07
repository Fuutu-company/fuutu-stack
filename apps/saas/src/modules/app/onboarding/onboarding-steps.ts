import { insertAfter } from "@fuutu/utils/insert-after";
import type { ComponentType } from "react";

export type KitOnboardingStepId = "profile" | "organization";

export interface OnboardingStepProps {
	/** Continue to the next step (call after your step saved its data). */
	onNext(): void;
	onBack(): void;
}

/** App-provided wizard step — see `app-onboarding.tsx`. */
export interface AppOnboardingStep {
	/** Unique step id; must not reuse a kit id (`profile`, `organization`, `done`). */
	id: string;
	/** Kit step to follow; omitted or disabled (orgs off) → right before `done`. */
	after?: KitOnboardingStepId;
	/** Heading, i18n key under `onboarding.*`. */
	titleKey: string;
	/** Feature gate — `false` leaves the step out. Default `true`. */
	enabled?: boolean;
	Component: ComponentType<OnboardingStepProps>;
}

const DONE_STEP = "done";

/** Kit steps, app steps placed by `after`, and `done` always last. */
export function buildOnboardingSteps(
	orgsEnabled: boolean,
	appSteps: readonly Pick<AppOnboardingStep, "id" | "after" | "enabled">[],
): string[] {
	const kitSteps = orgsEnabled
		? ["profile", "organization", DONE_STEP]
		: ["profile", DONE_STEP];
	// Merging with `done` in the list rejects an extra reusing its id.
	const merged = insertAfter(
		kitSteps,
		appSteps
			.filter((step) => step.enabled !== false)
			.map((step) => ({ after: step.after, item: step.id })),
		(id) => id,
	);
	return [...merged.filter((id) => id !== DONE_STEP), DONE_STEP];
}

/** In `forced` mode the org step is left out once the user belongs to an org. */
export function onboardingStepsFor(
	organizationsMode: "off" | "on" | "forced",
	hasOrganization: boolean,
	appSteps: readonly Pick<AppOnboardingStep, "id" | "after" | "enabled">[],
): string[] {
	const steps = buildOnboardingSteps(organizationsMode !== "off", appSteps);
	return organizationsMode === "forced" && hasOrganization
		? steps.filter((id) => id !== "organization")
		: steps;
}

/** Skips `completed` steps that must not run twice (e.g. `organization`); `done` is never skipped. */
export function nextOnboardingStep(
	steps: readonly string[],
	from: string,
	completed: readonly string[] = [],
): string {
	for (let i = steps.indexOf(from) + 1; i < steps.length; i++) {
		const id = steps[i];
		if (id && (id === DONE_STEP || !completed.includes(id))) return id;
	}
	return DONE_STEP;
}

export function previousOnboardingStep(
	steps: readonly string[],
	from: string,
	completed: readonly string[] = [],
): string {
	for (let i = steps.indexOf(from) - 1; i >= 0; i--) {
		const id = steps[i];
		if (id && !completed.includes(id)) return id;
	}
	return from;
}

/**
 * Opens no earlier than the step after `reached` (what the user's data
 * proves done): tab progress lives in sessionStorage, so a new tab would
 * otherwise start over.
 */
export function resumeOnboardingStep(
	steps: readonly string[],
	completed: readonly string[],
	saved: string | null,
	reached: string | null = null,
): string {
	const local =
		saved && steps.includes(saved)
			? completed.includes(saved)
				? nextOnboardingStep(steps, saved, completed)
				: saved
			: (steps[0] ?? DONE_STEP);
	if (!reached || !steps.includes(reached)) return local;
	const proven = nextOnboardingStep(steps, reached, completed);
	return steps.indexOf(local) >= steps.indexOf(proven) ? local : proven;
}
