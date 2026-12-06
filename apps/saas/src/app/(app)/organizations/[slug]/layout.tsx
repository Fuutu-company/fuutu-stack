import type { PropsWithChildren } from "react";
import {
	requireOrgMembership,
	requireOrgSettingsGate,
} from "@/lib/auth-server";

interface Props {
	params: Promise<{ slug: string }>;
}

export default async function OrganizationLayout({
	children,
	params,
}: PropsWithChildren<Props>) {
	const { slug } = await params;
	// Defense in depth: org-scoped oRPC procedures enforce membership
	// server-side — this keeps the org shell (dashboard, chat, crm,
	// invoices) from rendering at all for non-members.
	await requireOrgMembership(slug);
	// Org settings the role may not view redirect to the org home here —
	// above this segment's loading.tsx, so a real 307 with no flash (a
	// plain member uses the app and never configures the org).
	await requireOrgSettingsGate();
	return <>{children}</>;
}
