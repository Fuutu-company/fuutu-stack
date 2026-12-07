"use server";

import { setOnboardingComplete } from "@fuutu/db";
import { appCanCompleteOnboarding } from "@/app-onboarding.server";
import { requireAuth } from "@/lib/auth-server";

/**
 * `onboardingComplete` is `input: false`, so clients can't flip it. Anyone
 * signed in can call this directly; `appCanCompleteOnboarding` enforces
 * required steps (`{ ok: false }` when it refuses).
 */
export async function completeOnboardingAction(): Promise<{ ok: boolean }> {
	const session = await requireAuth();
	if (
		appCanCompleteOnboarding &&
		!(await appCanCompleteOnboarding(session.user.id))
	) {
		return { ok: false };
	}
	await setOnboardingComplete(session.user.id);
	return { ok: true };
}
