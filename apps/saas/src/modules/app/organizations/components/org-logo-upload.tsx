"use client";

import { authClient } from "@fuutu/auth/client";
import { createLogger } from "@fuutu/logs";
import {
	hasOrgPermission,
	ORG_POLICY,
	OrgAccessControl,
	PERMISSIONS,
	toOrgRole,
} from "@fuutu/rbac";
import type { StorageBucketAlias } from "@fuutu/storage";
import { Button, Card, CardContent } from "@fuutu/ui";
import { Building2, Trash2, Upload } from "lucide-react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { planGateMessage } from "@/lib/api-error";
import { orpc } from "@/utils/orpc";
import { orgLogoKey } from "../org-logo-key";
import {
	useFullOrganization,
	useInvalidateOrganization,
} from "../use-full-organization";

const MAX_LOGO_SIZE = 5 * 1024 * 1024;

const log = createLogger({ scope: "org-logo-upload" });

const ac = new OrgAccessControl(ORG_POLICY);

type Member = {
	id: string;
	userId: string;
	role: string;
};

type FullOrg = {
	id: string;
	name: string;
	slug: string;
	logo?: string | null;
	members?: Member[];
};

export function OrgLogoUpload({ slug }: { slug: string }) {
	const t = useTranslations("organizations");
	const tRoot = useTranslations();
	const { data: session } = authClient.useSession();
	const orgQuery = useFullOrganization(slug);
	const invalidateOrganization = useInvalidateOrganization();
	// Better Auth's getFullOrganization() returns a superset of FullOrg — narrowing is safe.
	const org = (orgQuery.data ?? null) as FullOrg | null;
	const [uploading, setUploading] = useState(false);
	const [removing, setRemoving] = useState(false);
	const [status, setStatus] = useState<string | null>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);

	const currentUserId = session?.user?.id;
	const currentUserRole = org?.members?.find(
		(m) => m.userId === currentUserId,
	)?.role;
	const canEdit = currentUserRole
		? hasOrgPermission(
				ac,
				toOrgRole(currentUserRole),
				PERMISSIONS.ORGANIZATION.UPDATE,
			)
		: false;

	async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
		const file = e.target.files?.[0];
		if (!canEdit || !file || !org || uploading) return;
		if (file.size > MAX_LOGO_SIZE) {
			setStatus(t("settings.logo.tooLarge"));
			return;
		}
		setUploading(true);
		setStatus(null);
		try {
			const key = orgLogoKey(file.name);
			const bucket: StorageBucketAlias = "organization-logos";
			const presigned = await orpc.storage.upload.createPresigned.call({
				bucket,
				key,
				contentType: file.type,
				contentLength: file.size,
				organizationId: org.id,
			});

			const putRes = await fetch(presigned.url, {
				method: "PUT",
				body: file,
				headers: presigned.headers,
			});
			if (!putRes.ok) {
				throw new Error(`logo upload rejected: ${putRes.status}`);
			}

			const logoUrl = `/image-proxy/organization-logos/${org.id}/${key}`;
			await orpc.organizations.update.call({
				organizationId: org.id,
				logo: logoUrl,
			});

			setStatus(t("settings.logo.saved"));
			await invalidateOrganization(slug);
		} catch (e) {
			log.error("logo upload failed", { err: e });
			setStatus(
				planGateMessage(e, tRoot, "organizations.settings.logo.failed"),
			);
		} finally {
			setUploading(false);
			if (fileInputRef.current) fileInputRef.current.value = "";
		}
	}

	async function handleRemove() {
		if (!canEdit || !org?.logo) return;
		setRemoving(true);
		setStatus(null);
		try {
			await orpc.organizations.update.call({
				organizationId: org.id,
				logo: null,
			});
			setStatus(t("settings.logo.saved"));
			await invalidateOrganization(slug);
		} catch (e) {
			log.error("logo removal failed", { err: e });
			setStatus(
				planGateMessage(e, tRoot, "organizations.settings.logo.failed"),
			);
		} finally {
			setRemoving(false);
		}
	}

	if (!org) return null;

	return (
		<Card className="py-0">
			<CardContent className="space-y-4 p-6 md:p-8">
				<div>
					<h3 className="font-bold font-heading text-lg tracking-heading">
						{t("settings.logo.title")}
					</h3>
					<p className="text-muted-foreground text-sm">
						{t("settings.logo.description")}
					</p>
				</div>
				<div className="flex items-center gap-4">
					<div className="relative flex size-16 items-center justify-center overflow-hidden rounded-lg border bg-muted">
						{org.logo ? (
							<Image
								src={org.logo}
								alt={org.name}
								fill
								unoptimized
								className="object-cover"
							/>
						) : (
							<Building2 className="size-8 text-muted-foreground" />
						)}
					</div>
					<div className="space-y-2">
						{canEdit && (
							<div className="flex items-center gap-2">
								{/* The button is a <label> for the file input — the dialog
								    opens natively without JS, so it works in every browser
								    (Safari ignores .click() on hidden file inputs). */}
								<Button variant="outline" size="sm" asChild>
									<label htmlFor="org-logo-input" className="cursor-pointer">
										<Upload className="size-4" />
										{uploading
											? t("settings.logo.uploading")
											: t("settings.logo.upload")}
									</label>
								</Button>
								{org.logo && (
									<Button
										variant="ghost"
										size="sm"
										status={removing ? "pending" : "idle"}
										pendingLabel={t("settings.logo.removing")}
										onClick={handleRemove}
									>
										<Trash2 className="size-4" />
										{t("settings.logo.remove")}
									</Button>
								)}
							</div>
						)}
						<p className="text-muted-foreground text-xs">
							{t("settings.logo.hint")}
						</p>
					</div>
				</div>
				{status && <p className="text-muted-foreground text-sm">{status}</p>}
				{canEdit && (
					<input
						id="org-logo-input"
						ref={fileInputRef}
						type="file"
						accept="image/png,image/jpeg,image/webp"
						className="sr-only"
						onChange={handleUpload}
					/>
				)}
			</CardContent>
		</Card>
	);
}
