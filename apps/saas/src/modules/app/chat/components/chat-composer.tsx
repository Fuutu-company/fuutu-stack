"use client";

import type { ChatStatus } from "ai";
import { FileText, Paperclip, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { type KeyboardEvent, type RefObject, useCallback } from "react";
import { toast } from "sonner";
import {
	PromptInput,
	PromptInputButton,
	type PromptInputErrorCode,
	PromptInputFooter,
	PromptInputHeader,
	type PromptInputMessage,
	PromptInputSelect,
	PromptInputSelectContent,
	PromptInputSelectItem,
	PromptInputSelectTrigger,
	PromptInputSelectValue,
	PromptInputSubmit,
	PromptInputTextarea,
	PromptInputTools,
	usePromptInputAttachments,
} from "@/components/ai-elements/prompt-input";
import type { ChatModelOption } from "./chat-types";

export type ChatComposerProps = {
	value: string;
	onValueChange: (value: string) => void;
	status: ChatStatus;
	onSubmit: (message: PromptInputMessage) => void;
	onStop: () => void;
	/** ↑ in an empty composer — edit the last message. */
	onEditLast?: () => void;
	models: ChatModelOption[];
	model: string;
	onModelChange: (model: string) => void;
	attachmentTypes: readonly string[];
	maxAttachmentBytes: number;
	disabled?: boolean;
	textareaRef?: RefObject<HTMLTextAreaElement | null>;
};

function formatBytes(bytes: number): string {
	return bytes >= 1024 * 1024
		? `${Math.round(bytes / (1024 * 1024))} MB`
		: `${Math.round(bytes / 1024)} KB`;
}

function AttachmentList() {
	const t = useTranslations("chat.composer");
	const { files, remove } = usePromptInputAttachments();
	if (files.length === 0) return null;
	return (
		<PromptInputHeader className="px-3 pt-3">
			{files.map((file) => (
				<span
					className="inline-flex max-w-48 items-center gap-1.5 rounded-full bg-muted py-1 pr-1 pl-2.5 text-foreground text-xs"
					key={file.id}
				>
					{file.mediaType.startsWith("image/") ? (
						<img
							alt=""
							className="size-5 rounded-full object-cover"
							src={file.url}
						/>
					) : (
						<FileText className="size-3.5 shrink-0" />
					)}
					<span className="truncate">{file.filename}</span>
					<button
						aria-label={t("removeAttachment", { name: file.filename ?? "" })}
						className="rounded-full p-0.5 hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
						onClick={() => remove(file.id)}
						type="button"
					>
						<X className="size-3" />
					</button>
				</span>
			))}
		</PromptInputHeader>
	);
}

function AttachButton() {
	const t = useTranslations("chat.composer");
	const { openFileDialog } = usePromptInputAttachments();
	return (
		<PromptInputButton
			aria-label={t("attach")}
			onClick={openFileDialog}
			tooltip={t("attach")}
		>
			<Paperclip className="size-4" />
		</PromptInputButton>
	);
}

/** The centred composer: text, attachments, model and send / stop. */
export function ChatComposer({
	value,
	onValueChange,
	status,
	onSubmit,
	onStop,
	onEditLast,
	models,
	model,
	onModelChange,
	attachmentTypes,
	maxAttachmentBytes,
	disabled,
	textareaRef,
}: ChatComposerProps) {
	const t = useTranslations("chat.composer");
	const busy = status === "submitted" || status === "streaming";
	const current = models.find((m) => m.id === model) ?? models[0];
	const allowsAttachments = current?.attachments === true;

	const handleError = useCallback(
		(code: PromptInputErrorCode) => {
			toast.error(
				t(`errors.${code}`, { size: formatBytes(maxAttachmentBytes) }),
			);
		},
		[t, maxAttachmentBytes],
	);

	const handleKeyDown = useCallback(
		(e: KeyboardEvent<HTMLTextAreaElement>) => {
			if (e.key === "Escape" && busy) {
				e.preventDefault();
				onStop();
			} else if (e.key === "ArrowUp" && !e.currentTarget.value && onEditLast) {
				e.preventDefault();
				onEditLast();
			}
		},
		[busy, onStop, onEditLast],
	);

	return (
		<div className="flex w-full flex-col gap-1.5">
			<PromptInput
				accept={allowsAttachments ? attachmentTypes.join(",") : undefined}
				fileInputLabel={t("fileInput")}
				groupClassName="rounded-3xl bg-card shadow-sm"
				maxFileSize={maxAttachmentBytes}
				maxFiles={1}
				onError={handleError}
				onSubmit={(message) => {
					if (!message.text.trim() && message.files.length === 0) return;
					onSubmit(message);
				}}
			>
				{allowsAttachments ? <AttachmentList /> : null}
				<PromptInputTextarea
					aria-label={t("placeholder")}
					className="px-4"
					disabled={disabled}
					onChange={(e) => onValueChange(e.currentTarget.value)}
					onKeyDown={handleKeyDown}
					placeholder={t("placeholder")}
					ref={textareaRef}
					value={value}
				/>
				<PromptInputFooter className="px-2 pb-2">
					<PromptInputTools>
						{allowsAttachments ? <AttachButton /> : null}
						{models.length > 1 ? (
							<PromptInputSelect onValueChange={onModelChange} value={model}>
								<PromptInputSelectTrigger aria-label={t("model")}>
									<PromptInputSelectValue />
								</PromptInputSelectTrigger>
								<PromptInputSelectContent>
									{models.map((m) => (
										<PromptInputSelectItem key={m.id} value={m.id}>
											{m.label}
										</PromptInputSelectItem>
									))}
								</PromptInputSelectContent>
							</PromptInputSelect>
						) : null}
					</PromptInputTools>
					<PromptInputSubmit
						disabled={disabled || (!busy && !value.trim())}
						labels={{ submit: t("submit"), stop: t("stop") }}
						onStop={onStop}
						status={status}
					/>
				</PromptInputFooter>
			</PromptInput>
			<p className="hidden text-center text-muted-foreground text-xs sm:block">
				{t("disclaimer")} · {t("shortcuts")}
			</p>
		</div>
	);
}
