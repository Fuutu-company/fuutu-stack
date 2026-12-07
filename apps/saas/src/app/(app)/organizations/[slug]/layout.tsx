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
	// Procedures enforce membership too; this keeps the org shell from rendering.
	await requireOrgMembership(slug);
	// Settings sections the role may not view: a real 307 to the org home, above loading.tsx.
	await requireOrgSettingsGate();
	return <>{children}</>;
}
