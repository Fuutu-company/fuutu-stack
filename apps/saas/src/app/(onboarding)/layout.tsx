import { DashboardLayout } from "@app/layouts/dashboard-layout";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import type { PropsWithChildren } from "react";
import { requireUnfinishedOnboarding } from "@/lib/auth-server";

/**
 * Own route group outside `(app)`: a target inside it would reuse the cached
 * segment holding the redirect and loop.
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
