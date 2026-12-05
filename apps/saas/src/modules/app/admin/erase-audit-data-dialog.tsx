"use client";

import { createLogger } from "@fuutu/logs";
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
	Input,
	Label,
} from "@fuutu/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Eraser, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { toast } from "sonner";
import { orpc } from "@/utils/orpc";
import { adminErrorKey } from "./admin-error";
import {
	canPreviewErasure,
	type ErasureDraft,
	type ErasureSubject,
	erasureSubject,
	isEmailInvalid,
} from "./erase-audit-data";
import { ReasonField } from "./user-detail/action-dialog";

const log = createLogger({ scope: "admin-audit-erase" });

const EMPTY_DRAFT: ErasureDraft = { email: "", userId: "", reason: "" };

/**
 * "Erase personal data" on the admin audit-log page: an erasure request
 * in two steps — whom and why, then how many audit entries change —
 * before `admin.auditLogs.erase` runs.
 */
export function EraseAuditDataButton() {
	const t = useTranslations("admin.auditLogs.erase");
	const [open, setOpen] = useState(false);
	return (
		<>
			<Button
				variant="outline"
				size="sm"
				onClick={() => setOpen(true)}
				data-testid="audit-erase-open"
			>
				<Eraser aria-hidden />
				{t("open")}
			</Button>
			{/* Mounted only while open: each request starts empty. */}
			{open ? <EraseAuditDataDialog onClose={() => setOpen(false)} /> : null}
		</>
	);
}

function EraseAuditDataDialog({ onClose }: { onClose: () => void }) {
	const t = useTranslations("admin.auditLogs.erase");
	const tAdmin = useTranslations("admin");
	const tCommon = useTranslations("common");
	const queryClient = useQueryClient();
	const [draft, setDraft] = useState<ErasureDraft>(EMPTY_DRAFT);
	// Set after the preview: the confirm step for exactly this subject.
	const [preview, setPreview] = useState<{
		subject: ErasureSubject;
		rows: number;
	} | null>(null);

	const onError = (error: unknown) => {
		log.error("audit erasure failed", { err: error });
		toast.error(tAdmin(`errors.${adminErrorKey(error)}`));
	};
	const previewMutation = useMutation({
		mutationFn: (subject: ErasureSubject) =>
			orpc.admin.auditLogs.erasePreview.call(subject),
		onSuccess: (result, subject) => setPreview({ subject, rows: result.rows }),
		onError,
	});
	const eraseMutation = useMutation({
		mutationFn: (subject: ErasureSubject) =>
			orpc.admin.auditLogs.erase.call({
				...subject,
				reason: draft.reason.trim(),
			}),
		onSuccess: async (result) => {
			toast.success(t("done", { rows: result.rows }));
			await queryClient.invalidateQueries({ queryKey: orpc.admin.key() });
			onClose();
		},
		onError,
	});
	const busy = previewMutation.isPending || eraseMutation.isPending;

	return (
		<Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
			<DialogContent closeLabel={tCommon("close")} data-testid="audit-erase">
				<form
					className="grid gap-4"
					onSubmit={(event) => {
						event.preventDefault();
						if (busy) return;
						if (preview) {
							if (preview.rows > 0) eraseMutation.mutate(preview.subject);
							return;
						}
						const subject = erasureSubject(draft);
						if (subject && canPreviewErasure(draft))
							previewMutation.mutate(subject);
					}}
				>
					<DialogHeader>
						<DialogTitle>
							{preview ? t("confirmTitle") : t("title")}
						</DialogTitle>
						<DialogDescription>{t("description")}</DialogDescription>
					</DialogHeader>
					{preview ? (
						<ErasurePreview rows={preview.rows} />
					) : (
						<ErasureForm draft={draft} onChange={setDraft} />
					)}
					<DialogFooter>
						{preview ? (
							<Button
								type="button"
								variant="outline"
								disabled={busy}
								onClick={() => setPreview(null)}
							>
								{t("back")}
							</Button>
						) : (
							<Button
								type="button"
								variant="outline"
								disabled={busy}
								onClick={onClose}
							>
								{tCommon("cancel")}
							</Button>
						)}
						{preview ? (
							<Button
								type="submit"
								variant="destructive"
								disabled={busy || preview.rows === 0}
								data-testid="audit-erase-confirm"
							>
								{eraseMutation.isPending
									? t("erasing")
									: t("confirm", { rows: preview.rows })}
							</Button>
						) : (
							<Button
								type="submit"
								disabled={busy || !canPreviewErasure(draft)}
								data-testid="audit-erase-preview"
							>
								{previewMutation.isPending ? t("previewing") : t("preview")}
							</Button>
						)}
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

/** Step 1: whom (email and/or user id) and why. */
export function ErasureForm({
	draft,
	onChange,
}: {
	draft: ErasureDraft;
	onChange: (draft: ErasureDraft) => void;
}) {
	const t = useTranslations("admin.auditLogs.erase");
	const emailId = useId();
	const emailErrorId = useId();
	const userIdId = useId();
	const hintId = useId();
	const emailInvalid = isEmailInvalid(draft.email);
	return (
		<div className="space-y-4">
			<div className="space-y-2">
				<Label htmlFor={emailId}>{t("email")}</Label>
				<Input
					id={emailId}
					type="email"
					value={draft.email}
					placeholder={t("emailPlaceholder")}
					autoComplete="off"
					maxLength={254}
					aria-invalid={emailInvalid || undefined}
					aria-describedby={emailInvalid ? emailErrorId : hintId}
					onChange={(e) => onChange({ ...draft, email: e.target.value })}
				/>
				{emailInvalid ? (
					<p id={emailErrorId} className="text-destructive text-xs">
						{t("invalidEmail")}
					</p>
				) : null}
			</div>
			<div className="space-y-2">
				<Label htmlFor={userIdId}>{t("userId")}</Label>
				<Input
					id={userIdId}
					value={draft.userId}
					placeholder={t("userIdPlaceholder")}
					autoComplete="off"
					maxLength={64}
					aria-describedby={hintId}
					onChange={(e) => onChange({ ...draft, userId: e.target.value })}
				/>
				<p id={hintId} className="text-muted-foreground text-xs">
					{t("subjectHint")}
				</p>
			</div>
			<ReasonField
				value={draft.reason}
				onChange={(reason) => onChange({ ...draft, reason })}
			/>
		</div>
	);
}

/** Step 2: how many audit entries the erasure changes. */
export function ErasurePreview({ rows }: { rows: number }) {
	const t = useTranslations("admin.auditLogs.erase");
	return (
		<Alert
			variant={rows > 0 ? "destructive" : "default"}
			data-testid="audit-erase-count"
			data-rows={rows}
		>
			<TriangleAlert />
			<AlertDescription>
				{rows > 0 ? t("affected", { rows }) : t("none")}
			</AlertDescription>
		</Alert>
	);
}
