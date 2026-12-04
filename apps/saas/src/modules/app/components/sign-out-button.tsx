"use client";

import { authClient } from "@fuutu/auth/client";
import { authConfig } from "@fuutu/auth/config";
import { Button } from "@fuutu/ui";
import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";

/**
 * Sign-out for focused routes (onboarding), where the sidebar and its
 * user menu are hidden. `iconOnly` for the mobile top bar.
 */
export function SignOutButton({ iconOnly = false }: { iconOnly?: boolean }) {
	const t = useTranslations("navigation");
	const router = useRouter();
	const [pending, setPending] = useState(false);

	async function signOut() {
		setPending(true);
		await authClient.signOut({
			fetchOptions: {
				onSuccess: () => {
					router.push(authConfig.redirects.afterSignOut);
					router.refresh();
				},
			},
		});
		setPending(false);
	}

	return (
		<Button
			variant="ghost"
			size={iconOnly ? "icon" : "sm"}
			className={iconOnly ? "h-8 w-8 shrink-0" : undefined}
			onClick={signOut}
			disabled={pending}
			aria-label={iconOnly ? t("signOut") : undefined}
			data-testid="focused-sign-out"
		>
			<LogOut className="size-4" />
			{iconOnly ? null : t("signOut")}
		</Button>
	);
}
