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
} from "@fuutu/ui";
import { LogOut } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { useImpersonating } from "@/lib/use-impersonating";
import { syncOrganizationState } from "./sync-organization-state";
import { useInvalidateOrganization } from "./use-full-organization";

const log = createLogger({ scope: "org-leave" });

/** Better Auth refuses the only owner (an org always keeps one). */
const ONLY_OWNER = "YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER";

/**
 * "Leave" on the organizations list — outside org settings, so a plain
 * member (who sees no settings) can leave too. Better Auth's
 * `/organization/leave` keeps the last owner, rejects impersonation,
 * revokes the member's org API keys, syncs paid seats and writes the
 * audit event (auth hooks).
 */
export function LeaveOrganizationButton({
	org,
	onLeft,
}: {
	org: { id: string; slug: string; name: string };
	onLeft: () => void | Promise<void>;
}) {
	const t = useTranslations("organizations.list");
	const invalidateOrganization = useInvalidateOrganization();
	const impersonating = useImpersonating();
	const [busy, setBusy] = useState(false);

	async function leave() {
		setBusy(true);
		const { error } = await authClient.organization.leave({
			organizationId: org.id,
		});
		if (error) {
			log.warn("leave organization failed", { code: error.code });
			// A refused action answers with a toast, as everywhere in the app.
			toast.error(
				error.code === ONLY_OWNER
					? t("leaveOnlyOwner", { org: org.name })
					: t("leaveFailed", { org: org.name }),
			);
			setBusy(false);
			return;
		}
		await invalidateOrganization(org.slug, { remove: true });
		await syncOrganizationState();
		setBusy(false);
		await onLeft();
	}

	return (
		<AlertDialog>
			<AlertDialogTrigger asChild>
				<Button
					variant="ghost"
					size="sm"
					disabled={busy || impersonating}
					aria-label={t("leaveAria", { org: org.name })}
					data-testid={`org-leave-${org.slug}`}
				>
					<LogOut className="size-4" />
					{t("leave")}
				</Button>
			</AlertDialogTrigger>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>
						{t("leaveConfirmTitle", { org: org.name })}
					</AlertDialogTitle>
					<AlertDialogDescription>
						{t("leaveConfirmDescription", { org: org.name })}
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
	);
}
