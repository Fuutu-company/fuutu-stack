"use client";

import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@fuutu/ui";
import { useTranslations } from "next-intl";
import { CreateOrganizationForm } from "./create-organization-form";

/**
 * The create-organization dialog every entry point opens (switcher "+",
 * `/organizations`, the personal home). Creating lands in the new org,
 * active and in the switcher. The form unmounts on close, so each open
 * starts empty.
 */
export function CreateOrganizationDialog({
	open,
	onOpenChange,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const t = useTranslations("organizations.create");
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent data-testid="create-organization-dialog">
				<DialogHeader>
					<DialogTitle>{t("title")}</DialogTitle>
					<DialogDescription>{t("description")}</DialogDescription>
				</DialogHeader>
				{open && (
					<CreateOrganizationForm
						onCancel={() => onOpenChange(false)}
						onCreated={() => onOpenChange(false)}
					/>
				)}
			</DialogContent>
		</Dialog>
	);
}
