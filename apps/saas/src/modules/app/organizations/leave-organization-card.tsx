"use client";

import { authClient } from "@fuutu/auth/client";
import { createLogger } from "@fuutu/logs";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
	Button,
	Card,
	CardContent,
} from "@fuutu/ui";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useImpersonating } from "@/lib/use-impersonating";
import { syncOrganizationState } from "./sync-organization-state";
import { useInvalidateOrganization } from "./use-full-organization";

const log = createLogger({ scope: "org-leave" });

/** Better Auth refuses the only owner (an org always keeps one). */
const ONLY_OWNER = "YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER";

/**
 * "Leave organization" on My membership. Better Auth's `/organization/leave`
 * keeps the last owner, rejects impersonation, revokes the member's org API
 * keys, syncs paid seats and writes the audit event (auth hooks).
 */
export function LeaveOrganizationCard({
	slug,
	organizationId,
	orgName,
}: {
	slug: string;
	organizationId: string;
	orgName: string;
}) {
	const t = useTranslations("organizations.settings.membership");
	const router = useRouter();
	const invalidateOrganization = useInvalidateOrganization();
	const impersonating = useImpersonating();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function leave() {
		setBusy(true);
		setError(null);
		const { error: failure } = await authClient.organization.leave({
			organizationId,
		});
		if (failure) {
			log.warn("leave organization failed", { code: failure.code });
			setError(
				failure.code === ONLY_OWNER ? t("leaveOnlyOwner") : t("leaveFailed"),
			);
			setBusy(false);
			return;
		}
		await invalidateOrganization(slug, { remove: true });
		await syncOrganizationState();
		router.push("/organizations");
		router.refresh();
	}

	return (
		<Card
			className="bg-destructive/5 py-0 ring-destructive/30"
			data-testid="membership-leave"
		>
			<CardContent className="space-y-4 p-6 md:p-8">
				<div>
					<h2 className="font-bold font-heading text-destructive text-lg tracking-heading">
						{t("leaveTitle")}
					</h2>
					<p className="text-muted-foreground text-sm">
						{t("leaveDescription", { org: orgName })}
					</p>
				</div>
				{error && (
					<div
						role="alert"
						className="rounded-md bg-destructive/10 p-3 text-destructive text-sm"
					>
						{error}
					</div>
				)}
				<AlertDialog>
					<AlertDialogTrigger asChild>
						<Button variant="destructive" disabled={busy || impersonating}>
							{t("leaveCta")}
						</Button>
					</AlertDialogTrigger>
					<AlertDialogContent>
						<AlertDialogHeader>
							<AlertDialogTitle>
								{t("leaveConfirmTitle", { org: orgName })}
							</AlertDialogTitle>
							<AlertDialogDescription>
								{t("leaveConfirmDescription")}
							</AlertDialogDescription>
						</AlertDialogHeader>
						<AlertDialogFooter>
							<AlertDialogCancel>{t("leaveCancel")}</AlertDialogCancel>
							<AlertDialogAction onClick={leave} variant="destructive">
								{t("leaveCta")}
							</AlertDialogAction>
						</AlertDialogFooter>
					</AlertDialogContent>
				</AlertDialog>
			</CardContent>
		</Card>
	);
}
