import { DashboardLayout } from "@app/layouts/dashboard-layout";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import type { PropsWithChildren } from "react";
import {
	isForeignOrgRoute,
	notFoundUnlessOrgMember,
	requireOnboarded,
} from "@/lib/auth-server";
import { isFeatureOffRoute, notFoundIfFeatureOff } from "@/lib/feature-routes";

/**
 * Next keeps the requested route's metadata for a layout `notFound()`, so
 * the 404 gets its title here instead.
 */
export async function generateMetadata(): Promise<Metadata> {
	if (!(await isFeatureOffRoute()) && !(await isForeignOrgRoute())) return {};
	const t = await getTranslations("common.notFound");
	return { title: t("title"), description: t("description") };
}

export default async function AppLayout({ children }: PropsWithChildren) {
	// Above every loading.tsx, so the status is a real 404.
	await notFoundIfFeatureOff();
	// `/onboarding` lives outside this group, so no redirect loop.
	await requireOnboarded();
	// The forced-mode org gate is in `(org-required)/layout.tsx` (this layout is
	// shared with /organizations). Other orgs' routes 404 here.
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
