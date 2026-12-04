"use client";

import {
	Alert,
	AlertDescription,
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Field,
	FieldDescription,
	FieldGroup,
	FieldLabel,
	Input,
} from "@fuutu/ui";
import { slugify } from "@fuutu/utils";
import { ImagePlus, Info, Lock } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";
import type { MockPlan } from "./mock-data";
import { OrgAvatar } from "./org-avatar";

export type CreateOrgInput = {
	name: string;
	slug: string;
	logo: string | null;
};

/**
 * Target UX (concept Part B): one dialog for every entry point — switcher,
 * organizations page, personal home, onboarding. The limit is visible before
 * submit; at the limit the form is replaced by the upgrade path.
 */
export function CreateOrgDialog({
	open,
	onOpenChange,
	used,
	max,
	plan,
	onCreate,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	used: number;
	max: number | "unlimited";
	plan: MockPlan;
	onCreate: (input: CreateOrgInput) => void;
}) {
	const t = useTranslations("orgConcept");
	const ids = { name: useId(), slug: useId(), logo: useId() };
	const [name, setName] = useState("");
	const [slug, setSlug] = useState("");
	const [slugTouched, setSlugTouched] = useState(false);
	const [logo, setLogo] = useState<string | null>(null);
	const atLimit = max !== "unlimited" && used >= max;
	const planName = t(`plans.${plan}`);

	useEffect(() => {
		if (!open) {
			setName("");
			setSlug("");
			setSlugTouched(false);
			setLogo(null);
		}
	}, [open]);

	function onNameChange(value: string) {
		setName(value);
		if (!slugTouched) setSlug(slugify(value));
	}

	function onLogoChange(file: File | undefined) {
		if (!file) return;
		setLogo(URL.createObjectURL(file));
	}

	function submit(e: React.FormEvent) {
		e.preventDefault();
		if (atLimit || !name.trim() || !slug) return;
		onCreate({ name: name.trim(), slug, logo });
	}

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>{t("create.title")}</DialogTitle>
					<DialogDescription>{t("create.description")}</DialogDescription>
				</DialogHeader>
				{atLimit ? (
					<Alert>
						<Lock className="size-4" />
						<AlertDescription>
							{t("create.limitReached", { max, plan: planName })}
						</AlertDescription>
					</Alert>
				) : (
					<form id="org-concept-create" onSubmit={submit}>
						<FieldGroup>
							<div className="flex items-center gap-4">
								<OrgAvatar name={name} logo={logo} size="lg" />
								<Field className="flex-1">
									<FieldLabel htmlFor={ids.logo}>{t("create.logo")}</FieldLabel>
									<div className="flex flex-wrap items-center gap-2">
										<Button type="button" variant="outline" size="sm" asChild>
											<label htmlFor={ids.logo}>
												<ImagePlus className="size-4" />
												{t("create.uploadLogo")}
											</label>
										</Button>
										{logo ? (
											<Button
												type="button"
												variant="ghost"
												size="sm"
												onClick={() => setLogo(null)}
											>
												{t("create.removeLogo")}
											</Button>
										) : null}
									</div>
									<input
										id={ids.logo}
										type="file"
										accept="image/png,image/jpeg,image/webp"
										className="sr-only"
										onChange={(e) => onLogoChange(e.target.files?.[0])}
									/>
									<FieldDescription>{t("create.logoHint")}</FieldDescription>
								</Field>
							</div>
							<Field>
								<FieldLabel htmlFor={ids.name}>{t("create.name")}</FieldLabel>
								<Input
									id={ids.name}
									value={name}
									onChange={(e) => onNameChange(e.target.value)}
									placeholder={t("create.namePlaceholder")}
									autoFocus
									required
								/>
							</Field>
							<Field>
								<FieldLabel htmlFor={ids.slug}>{t("create.slug")}</FieldLabel>
								<Input
									id={ids.slug}
									value={slug}
									onChange={(e) => {
										setSlugTouched(true);
										setSlug(slugify(e.target.value));
									}}
									required
								/>
								<FieldDescription>{t("create.slugHint")}</FieldDescription>
							</Field>
							{max !== "unlimited" ? (
								<Alert>
									<Info className="size-4" />
									<AlertDescription>
										{t("create.limit", { next: used + 1, max, plan: planName })}
									</AlertDescription>
								</Alert>
							) : null}
						</FieldGroup>
					</form>
				)}
				<DialogFooter>
					<Button
						type="button"
						variant="outline"
						onClick={() => onOpenChange(false)}
					>
						{t("create.cancel")}
					</Button>
					{atLimit ? (
						<Button type="button">{t("create.upgrade")}</Button>
					) : (
						<Button
							type="submit"
							form="org-concept-create"
							disabled={!name.trim() || !slug}
						>
							{t("create.submit")}
						</Button>
					)}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
