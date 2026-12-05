import { DashboardLayout } from "@app/layouts/dashboard-layout";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import type { PropsWithChildren } from "react";
import { notFoundUnlessOrgMember, requireOnboarded } from "@/lib/auth-server";
import { notFoundIfFeatureOff } from "@/lib/feature-routes";

export default async function AppLayout({ children }: PropsWithChildren) {
	// Switched-off modules (config.features) 404 here, above every
	// loading.tsx, so the status is a real 404.
	await notFoundIfFeatureOff();
	// CRITICAL: Validate session with DB check + onboarding gate.
	// `requireOnboarded` redirects unfinished users to `/onboarding`, which
	// lives outside this group (`(onboarding)`) — no loop (QA B01).
	await requireOnboarded();
	// The forced-organizations gate runs in `(org-required)/layout.tsx`:
	// this layout is shared with /organizations, where it redirects (QA B4-3).
	// Another org's routes 404 here, before the shell renders.
	await notFoundUnlessOrgMember();

	const locale = await getLocale();
	const messages = await getMessages();

	return (
		<NextIntlClientProvider locale={locale} messages={messages}>
			{/* The root layout already mounts the client providers (one QueryClient). */}
			<DashboardLayout>{children}</DashboardLayout>
		</NextIntlClientProvider>
	);
}
