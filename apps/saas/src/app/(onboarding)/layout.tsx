import { DashboardLayout } from "@app/layouts/dashboard-layout";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import type { PropsWithChildren } from "react";
import { requireUnfinishedOnboarding } from "@/lib/auth-server";

/**
 * `/onboarding` has its own route group, outside `(app)`: the `(app)`
 * layout redirects unfinished users here, and layouts are not re-rendered
 * on soft navigation — a target inside `(app)` would reuse the cached
 * `(app)` segment that holds the redirect and loop (QA B01). Same shell
 * as `(app)`; it renders focused (no sidebar, `focus-routes.ts`).
 * Finished users go to the dashboard (QA B13).
 */
export default async function OnboardingLayout({
	children,
}: PropsWithChildren) {
	await requireUnfinishedOnboarding();

	const locale = await getLocale();
	const messages = await getMessages();

	return (
		<NextIntlClientProvider locale={locale} messages={messages}>
			{/* The root layout already mounts the client providers (one QueryClient). */}
			<DashboardLayout>{children}</DashboardLayout>
		</NextIntlClientProvider>
	);
}
