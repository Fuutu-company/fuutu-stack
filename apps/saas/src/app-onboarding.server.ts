/**
 * App-owned — the kit never changes this file's content after release;
 * fill it for your app.
 *
 * Server-side gate for finishing onboarding: the wizard steps run on the
 * client, and anyone signed in can call the completion action directly.
 * Return `false` while a REQUIRED step's data is missing; `undefined` allows.
 *
 * ```ts
 * export const appCanCompleteOnboarding: AppCanCompleteOnboarding = async (
 *   userId,
 * ) => (await getUserRole(userId)) !== null;
 * ```
 */
export type AppCanCompleteOnboarding = (userId: string) => Promise<boolean>;

export const appCanCompleteOnboarding: AppCanCompleteOnboarding | undefined =
	undefined;
