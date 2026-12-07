import type { AppOnboardingStep } from "./modules/app/onboarding/onboarding-steps";

/**
 * App-owned — the kit never changes this file's content after release;
 * fill it for your app.
 *
 * App wizard steps, merged into `profile` → `organization` → `done`.
 * `Component` saves through your own procedure, then calls `onNext()`.
 * Steps run on the client only: enforce every REQUIRED step server-side in
 * `app-onboarding.server.ts`.
 *
 * ```tsx
 * export const appOnboardingSteps: readonly AppOnboardingStep[] = [
 *   { id: "role", after: "profile", titleKey: "role.heading", Component: RoleStep },
 * ];
 * ```
 */
export const appOnboardingSteps: readonly AppOnboardingStep[] = [];
