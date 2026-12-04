"use client";

import { AppHeader } from "@app/components/app-header";
import { MobileHeader } from "@app/components/mobile-header";
import {
	type ShellPreviewData,
	ShellPreviewProvider,
} from "@app/components/shell-preview";
import { AppSidebar } from "@app/components/sidebar";
import { PLAN_IDS, type PlanId } from "@fuutu/payments/config";
import { SidebarInset, SidebarProvider } from "@fuutu/ui";
import { PreviewFrame } from "@shared/components/preview-frame";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

const DEMO_ORG_ID = "design-demo-org";
/** Slug of the demo org: org routes of the preview start with `/organizations/<slug>`. */
export const DEMO_ORG_SLUG = "acme";
const PAID_PLAN: PlanId | undefined = PLAN_IDS.find((id) => id !== "free");

/** Demo session, organizations and route for the shell preview. */
function useDemoShell(pathname: string): ShellPreviewData {
	const t = useTranslations("designSystem.shell.demo");
	return {
		pathname,
		user: {
			id: "design-demo-user",
			name: t("userName"),
			email: t("userEmail"),
			role: "admin",
		},
		organizations: [
			{ id: DEMO_ORG_ID, name: t("orgName"), slug: DEMO_ORG_SLUG },
			{
				id: "design-demo-org-2",
				name: t("secondOrgName"),
				slug: "globex",
			},
		],
		orgPlans: PAID_PLAN ? { [DEMO_ORG_ID]: PAID_PLAN } : {},
		orgRole: "owner",
		unreadNotifications: 3,
	};
}

interface AppShellPreviewProps {
	/** Route the preview pretends to be on, e.g. `/dashboard`. */
	pathname: string;
	/** Accessible name of the framed preview. */
	label: string;
	children: ReactNode;
}

/**
 * The real app shell — `AppSidebar`, `MobileHeader` and `AppHeader` as the
 * dashboard layout composes them — inside a contained, inert frame. The
 * transform makes the frame the containing block of the fixed sidebar;
 * `embedded` keeps its open state out of the `sidebar_state` cookie.
 */
export function AppShellPreview({
	pathname,
	label,
	children,
}: AppShellPreviewProps) {
	const t = useTranslations("navigation");
	const demo = useDemoShell(pathname);

	return (
		<PreviewFrame
			role="group"
			aria-label={label}
			className="h-[38rem] overflow-hidden rounded-xl border bg-background [transform:translateZ(0)] [&_[data-slot=sidebar-container]]:h-full"
		>
			<ShellPreviewProvider value={demo}>
				<SidebarProvider
					embedded
					defaultOpen
					labels={{
						mobileTitle: t("sidebar.title"),
						mobileDescription: t("sidebar.description"),
						toggle: t("aria.toggleNavigation"),
					}}
					className="h-full min-h-0"
				>
					<AppSidebar />
					<SidebarInset className="min-w-0 overflow-y-auto">
						<MobileHeader />
						<AppHeader />
						<div className="min-w-0 flex-1 bg-background px-4 pt-4 pb-10 md:px-8 md:pt-0">
							{children}
						</div>
					</SidebarInset>
				</SidebarProvider>
			</ShellPreviewProvider>
		</PreviewFrame>
	);
}
