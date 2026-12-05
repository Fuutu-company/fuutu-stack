"use client";

import {
	Alert,
	AlertDescription,
	AlertTitle,
	Avatar,
	AvatarFallback,
	AvatarImage,
	Button,
	Field,
	FieldDescription,
	FieldError,
	FieldGroup,
	FieldLabel,
	Input,
} from "@fuutu/ui";
import { slugify } from "@fuutu/utils";
import { Building2, CircleAlert, ImagePlus, Info } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import {
	ORG_LOGO_ACCEPT,
	orgLogoErrorKey,
	readOrgLogo,
} from "./upload-organization-logo";
import {
	type CreatedOrganization,
	useCreateOrganization,
} from "./use-create-organization";

export interface CreateOrganizationFormProps {
	/** After a successful create (before navigation, if any). */
	onCreated?: (org: CreatedOrganization) => void;
	/** Renders a cancel button when set. */
	onCancel?: () => void;
	/** Open the new org's dashboard after creating (default true). */
	navigate?: boolean;
	/** Overrides the submit label (onboarding: "Create organization"). */
	submitLabel?: string;
	/** Extra secondary action next to submit (onboarding: "Skip for now"). */
	secondaryAction?: React.ReactNode;
}

/**
 * The organization create form — name, slug (suggested from the name,
 * editable), optional logo, and the owned-org cap before submit. Used by
 * `CreateOrganizationDialog` and inline by onboarding; at the cap it shows
 * why instead of the fields. Logic lives in `useCreateOrganization()`.
 */
export function CreateOrganizationForm({
	onCreated,
	onCancel,
	navigate = true,
	submitLabel,
	secondaryAction,
}: CreateOrganizationFormProps) {
	const t = useTranslations();
	const ids = { name: useId(), slug: useId(), logo: useId() };
	const { create, quota, isPending, error, slugError, clearSlugError } =
		useCreateOrganization();
	const [name, setName] = useState("");
	const [slug, setSlug] = useState("");
	const [slugEdited, setSlugEdited] = useState(false);
	const [logo, setLogo] = useState<File | null>(null);
	const [logoError, setLogoError] = useState<string | null>(null);
	const [readingLogo, setReadingLogo] = useState(false);
	const [preview, setPreview] = useState<string | null>(null);
	const logoInput = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (!logo) {
			setPreview(null);
			return;
		}
		const url = URL.createObjectURL(logo);
		setPreview(url);
		return () => URL.revokeObjectURL(url);
	}, [logo]);

	const atLimit = quota?.canCreate === false;
	const limit = typeof quota?.limit === "number" ? quota.limit : null;

	function onNameChange(value: string) {
		setName(value);
		if (!slugEdited) {
			setSlug(slugify(value));
			clearSlugError();
		}
	}

	// Read the file now: a file the browser cannot read (an online-only
	// cloud file) or a wrong type is refused here with a message, never
	// accepted silently and lost after the org exists.
	async function onLogoChange(file: File | undefined) {
		setLogoError(null);
		if (!file) return;
		setReadingLogo(true);
		const result = await readOrgLogo(file);
		setReadingLogo(false);
		if (result.ok) {
			setLogo(result.logo);
			return;
		}
		clearLogo();
		setLogoError(t(orgLogoErrorKey(result.error)));
	}

	function clearLogo() {
		setLogo(null);
		if (logoInput.current) logoInput.current.value = "";
	}

	async function submit(e: React.FormEvent) {
		e.preventDefault();
		if (atLimit || isPending || readingLogo || !name.trim() || !slug) return;
		const created = await create(
			{ name: name.trim(), slug, logo },
			{ navigate },
		);
		if (created) onCreated?.(created);
	}

	if (atLimit && quota) {
		return (
			<div className="space-y-4">
				<Alert data-testid="org-create-limit">
					<CircleAlert />
					<AlertTitle>{t("organizations.list.limitReachedTitle")}</AlertTitle>
					<AlertDescription>
						{t("organizations.list.limitReached", { owned: quota.owned })}
					</AlertDescription>
				</Alert>
				{(onCancel || secondaryAction) && (
					<div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
						{secondaryAction}
						{onCancel && (
							<Button type="button" variant="outline" onClick={onCancel}>
								{t("common.close")}
							</Button>
						)}
					</div>
				)}
			</div>
		);
	}

	return (
		<form onSubmit={submit} noValidate>
			<FieldGroup>
				<Field>
					<FieldLabel htmlFor={ids.name}>
						{t("organizations.list.name")}
					</FieldLabel>
					<Input
						id={ids.name}
						value={name}
						onChange={(e) => onNameChange(e.target.value)}
						placeholder={t("organizations.list.namePlaceholder")}
						maxLength={100}
						autoFocus
						required
					/>
				</Field>
				<Field data-invalid={slugError ? true : undefined}>
					<FieldLabel htmlFor={ids.slug}>
						{t("organizations.create.slug")}
					</FieldLabel>
					<Input
						id={ids.slug}
						value={slug}
						onChange={(e) => {
							setSlugEdited(true);
							setSlug(slugify(e.target.value));
							clearSlugError();
						}}
						placeholder={t("organizations.list.slugPlaceholder")}
						maxLength={64}
						aria-invalid={slugError ? true : undefined}
						aria-describedby={
							slugError
								? `${ids.slug}-hint ${ids.slug}-error`
								: `${ids.slug}-hint`
						}
						required
					/>
					<FieldDescription id={`${ids.slug}-hint`}>
						{t("organizations.create.slugHint", {
							slug: slug || t("organizations.list.slugPlaceholder"),
						})}
					</FieldDescription>
					{slugError && (
						<FieldError id={`${ids.slug}-error`} data-testid="org-slug-error">
							{slugError}
						</FieldError>
					)}
				</Field>
				<Field>
					<FieldLabel htmlFor={ids.logo}>
						{t("organizations.create.logo")}
					</FieldLabel>
					<div className="flex items-center gap-3">
						<Avatar className="size-12 rounded-lg">
							{preview ? (
								<AvatarImage
									src={preview}
									alt=""
									data-testid="org-logo-preview"
								/>
							) : null}
							<AvatarFallback className="rounded-lg">
								<Building2 className="size-5 text-muted-foreground" />
							</AvatarFallback>
						</Avatar>
						<Button type="button" variant="outline" size="sm" asChild>
							<label htmlFor={ids.logo}>
								<ImagePlus className="size-4" />
								{t("organizations.create.uploadLogo")}
							</label>
						</Button>
						{logo && (
							<Button
								type="button"
								variant="ghost"
								size="sm"
								onClick={clearLogo}
							>
								{t("organizations.create.removeLogo")}
							</Button>
						)}
						<input
							ref={logoInput}
							id={ids.logo}
							type="file"
							accept={ORG_LOGO_ACCEPT}
							className="sr-only"
							onChange={(e) => onLogoChange(e.target.files?.[0])}
						/>
					</div>
					<FieldDescription>
						{t("organizations.create.logoHint")}
					</FieldDescription>
					{logoError && (
						<FieldError data-testid="org-logo-error">{logoError}</FieldError>
					)}
				</Field>
				{quota && limit !== null && (
					<p
						data-testid="org-create-quota"
						className="flex items-center gap-2 text-muted-foreground text-sm"
					>
						<Info className="size-4 shrink-0" aria-hidden="true" />
						{t("organizations.create.quota", {
							next: quota.owned + 1,
							limit,
						})}
					</p>
				)}
				{error && (
					<div
						role="alert"
						className="rounded-md bg-destructive/10 p-3 text-destructive text-sm"
					>
						{error}
					</div>
				)}
				<div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
					{secondaryAction}
					{onCancel && (
						<Button type="button" variant="outline" onClick={onCancel}>
							{t("common.cancel")}
						</Button>
					)}
					<Button
						type="submit"
						disabled={isPending || readingLogo || !name.trim() || !slug}
					>
						{isPending
							? t("organizations.list.submitting")
							: (submitLabel ?? t("organizations.create.submit"))}
					</Button>
				</div>
			</FieldGroup>
		</form>
	);
}
