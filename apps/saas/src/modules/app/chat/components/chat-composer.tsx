"use client";

import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@fuutu/ui";
import type { ChatStatus } from "ai";
import {
	Brain,
	ChevronDown,
	FileText,
	Globe,
	ImageIcon,
	type LucideIcon,
	Paperclip,
	SlidersHorizontal,
	X,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
	type KeyboardEvent,
	type RefObject,
	useCallback,
	useMemo,
	useState,
} from "react";
import { toast } from "sonner";
import { Context } from "@/components/ai-elements/context";
import {
	ModelSelector,
	type ModelSelectorModel,
} from "@/components/ai-elements/model-selector";
import {
	PromptInput,
	PromptInputButton,
	type PromptInputErrorCode,
	PromptInputFooter,
	PromptInputHeader,
	type PromptInputMessage,
	PromptInputSubmit,
	PromptInputTextarea,
	PromptInputTools,
	usePromptInputAttachments,
} from "@/components/ai-elements/prompt-input";
import { SpeechInput } from "@/components/ai-elements/speech-input";
import type {
	ChatCapabilities,
	ChatCapabilityId,
	ChatCapabilityOption,
	ChatModelOption,
	ReasoningEffort,
} from "./chat-types";

export const CAPABILITY_ICONS: Record<ChatCapabilityId, LucideIcon> = {
	reasoning: Brain,
	search: Globe,
	image: ImageIcon,
};

const EFFORTS: ReasoningEffort[] = ["low", "medium", "high"];

/** Whether `model` can do `capability` (toggles are gated on this). */
export function modelSupports(
	model: ChatModelOption | undefined,
	capability: ChatCapabilityId,
): boolean {
	if (!model) return false;
	if (capability === "reasoning") return model.reasoning === true;
	if (capability === "search") return model.webSearch !== false;
	return model.imageGeneration !== false;
}

/** Whether `capability` is switched on in `capabilities`. */
export function isOn(
	capabilities: ChatCapabilities,
	capability: ChatCapabilityId,
): boolean {
	return capability === "reasoning"
		? capabilities.reasoning !== undefined
		: capabilities[capability] === true;
}

/** `capabilities` with `capability` switched on or off. */
export function withCapability(
	capabilities: ChatCapabilities,
	capability: ChatCapabilityId,
	on: boolean,
): ChatCapabilities {
	const next = { ...capabilities };
	if (capability === "reasoning") {
		if (on) next.reasoning = next.reasoning ?? "medium";
		else delete next.reasoning;
	} else if (on) next[capability] = true;
	else delete next[capability];
	return next;
}

/** Tokens of the conversation so far, for the context ring. */
export type ChatUsage = {
	used: number;
	inputTokens: number;
	outputTokens: number;
};

const PROVIDER_NAMES: Record<string, string> = {
	openrouter: "OpenRouter",
	google: "Google",
	openai: "OpenAI",
	anthropic: "Anthropic",
};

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
	/** Capabilities the server offers (toggles). */
	capabilityOptions: ChatCapabilityOption[];
	/** The capabilities switched on (already limited to what the model can). */
	capabilities: ChatCapabilities;
	onCapabilitiesChange: (capabilities: ChatCapabilities) => void;
	usage: ChatUsage | null;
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

function DemoBadge({ label }: { label: string }) {
	return (
		<span className="rounded-full border border-dashed px-1.5 py-px font-medium text-[10px] text-muted-foreground uppercase tracking-wide">
			{label}
		</span>
	);
}

/**
 * The capability toggles (reasoning with its effort, web search, image
 * generation) — combinable, gated on the model, demo ones marked — and a
 * chip per active one.
 */
function CapabilityMenu({
	options,
	capabilities,
	onChange,
	model,
	disabled,
}: {
	options: ChatCapabilityOption[];
	capabilities: ChatCapabilities;
	onChange: (capabilities: ChatCapabilities) => void;
	model: ChatModelOption | undefined;
	disabled?: boolean;
}) {
	const t = useTranslations("chat.composer.capabilities");
	const tc = useTranslations("chat.composer");
	if (options.length === 0) return null;
	const active = options.filter((option) => isOn(capabilities, option.id));
	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<PromptInputButton
						aria-label={t("trigger")}
						disabled={disabled}
						tooltip={t("trigger")}
					>
						<SlidersHorizontal className="size-4" />
					</PromptInputButton>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="start" className="w-80" side="top">
					<DropdownMenuLabel>{t("title")}</DropdownMenuLabel>
					{options.map((option) => {
						const Icon = CAPABILITY_ICONS[option.id];
						const supported = modelSupports(model, option.id);
						const on = isOn(capabilities, option.id);
						return (
							<div key={option.id}>
								<DropdownMenuCheckboxItem
									checked={on}
									className="items-start gap-2.5 rounded-xl py-2 pr-3 pl-8"
									disabled={!supported}
									onCheckedChange={(checked) =>
										onChange(
											withCapability(capabilities, option.id, checked === true),
										)
									}
									onSelect={(e) => e.preventDefault()}
									title={
										supported
											? undefined
											: t("unsupported", { model: model?.label ?? "" })
									}
								>
									<Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
									<span className="flex min-w-0 flex-col">
										<span className="flex items-center gap-1.5 font-medium">
											{t(`${option.id}.label`)}
											{option.demo ? <DemoBadge label={tc("demo")} /> : null}
										</span>
										<span className="text-muted-foreground text-xs">
											{supported
												? t(`${option.id}.description`)
												: t("unsupported", { model: model?.label ?? "" })}
										</span>
										{supported && option.creditSurcharge ? (
											<span className="text-muted-foreground text-xs">
												{t(`${option.id}.surcharge`, {
													credits: option.creditSurcharge,
												})}
											</span>
										) : null}
									</span>
								</DropdownMenuCheckboxItem>
								{option.id === "reasoning" && capabilities.reasoning ? (
									<DropdownMenuRadioGroup
										aria-label={t("effort")}
										className="flex gap-1 pb-1.5 pl-14"
										onValueChange={(value) =>
											onChange({
												...capabilities,
												reasoning: value as ReasoningEffort,
											})
										}
										value={capabilities.reasoning}
									>
										{EFFORTS.map((effort) => (
											<DropdownMenuRadioItem
												className="rounded-full border py-0.5 pr-2.5 pl-6 text-xs data-[state=checked]:border-primary data-[state=checked]:text-primary"
												key={effort}
												onSelect={(e) => e.preventDefault()}
												value={effort}
											>
												{t(`efforts.${effort}`)}
											</DropdownMenuRadioItem>
										))}
									</DropdownMenuRadioGroup>
								) : null}
							</div>
						);
					})}
					<DropdownMenuSeparator />
					<p className="px-2 pb-1 text-muted-foreground text-xs">{t("hint")}</p>
				</DropdownMenuContent>
			</DropdownMenu>
			{active.map((option) => {
				const Icon = CAPABILITY_ICONS[option.id];
				const label =
					option.id === "reasoning" && capabilities.reasoning
						? t("chip.reasoning", {
								effort: t(`efforts.${capabilities.reasoning}`),
							})
						: t(`${option.id}.label`);
				return (
					<span
						className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary/10 pr-1 pl-2.5 font-medium text-primary text-xs"
						key={option.id}
					>
						<Icon className="size-3.5" />
						{label}
						{option.demo ? <DemoBadge label={tc("demo")} /> : null}
						<button
							aria-label={t("turnOff", { capability: label })}
							className="rounded-full p-1 hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
							disabled={disabled}
							onClick={() =>
								onChange(withCapability(capabilities, option.id, false))
							}
							type="button"
						>
							<X className="size-3" />
						</button>
					</span>
				);
			})}
		</>
	);
}

/** The model button and its searchable dialog (shown from two models on). */
function ModelPicker({
	models,
	model,
	onModelChange,
	disabled,
}: {
	models: ChatModelOption[];
	model: string;
	onModelChange: (model: string) => void;
	disabled?: boolean;
}) {
	const t = useTranslations("chat.models");
	const [open, setOpen] = useState(false);
	const options = useMemo<ModelSelectorModel[]>(
		() =>
			models.map((m) => ({
				id: m.id,
				name: m.label,
				group:
					m.provider === "mock"
						? t("demoGroup")
						: (PROVIDER_NAMES[m.provider ?? ""] ?? m.provider ?? ""),
				badges: [
					...(m.reasoning ? [t("reasoning")] : []),
					...(m.attachments ? [t("vision")] : [t("textOnly")]),
				],
				description: m.provider === "mock" ? t("demoDescription") : m.id,
			})),
		[models, t],
	);
	if (models.length < 2) return null;
	const current = models.find((m) => m.id === model) ?? models[0];
	return (
		<>
			<PromptInputButton
				aria-haspopup="dialog"
				aria-label={t("trigger", { model: current?.label ?? "" })}
				className="w-auto max-w-44 gap-1 px-2.5 font-medium text-xs"
				disabled={disabled}
				onClick={() => setOpen(true)}
			>
				<span className="truncate">{current?.label}</span>
				<ChevronDown className="size-3.5 shrink-0" />
			</PromptInputButton>
			<ModelSelector
				labels={{
					title: t("title"),
					description: t("description"),
					search: t("search"),
					empty: t("empty"),
					close: t("close"),
				}}
				models={options}
				onOpenChange={setOpen}
				onValueChange={onModelChange}
				open={open}
				value={model}
			/>
		</>
	);
}

/** The centred composer: text, attachments, capabilities, model, voice and send / stop. */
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
	capabilityOptions,
	capabilities,
	onCapabilitiesChange,
	usage,
	attachmentTypes,
	maxAttachmentBytes,
	disabled,
	textareaRef,
}: ChatComposerProps) {
	const t = useTranslations("chat.composer");
	const locale = useLocale();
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

	const contextWindow = current?.contextWindow ?? 0;
	const usedPercent =
		usage && contextWindow > 0
			? new Intl.NumberFormat(locale, {
					style: "percent",
					maximumFractionDigits: 1,
				}).format(Math.min(1, usage.used / contextWindow))
			: "";

	return (
		<div className="flex w-full flex-col gap-1.5">
			<PromptInput
				accept={allowsAttachments ? attachmentTypes.join(",") : undefined}
				fileInputLabel={t("fileInput")}
				globalDrop={allowsAttachments}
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
					placeholder={
						capabilities.image
							? t("placeholders.image")
							: capabilities.search
								? t("placeholders.search")
								: t("placeholder")
					}
					ref={textareaRef}
					value={value}
				/>
				<PromptInputFooter className="gap-1 px-2 pb-2">
					<PromptInputTools className="min-w-0 flex-wrap">
						{allowsAttachments ? <AttachButton /> : null}
						<CapabilityMenu
							capabilities={capabilities}
							disabled={disabled}
							model={current}
							onChange={onCapabilitiesChange}
							options={capabilityOptions}
						/>
						<ModelPicker
							disabled={disabled}
							model={model}
							models={models}
							onModelChange={onModelChange}
						/>
					</PromptInputTools>
					<div className="flex shrink-0 items-center gap-1">
						{usage && contextWindow > 0 ? (
							<Context
								inputTokens={usage.inputTokens}
								labels={{
									trigger: t("context.trigger", { percent: usedPercent }),
									title: t("context.title"),
									input: t("context.input"),
									output: t("context.output"),
								}}
								locale={locale}
								maxTokens={contextWindow}
								outputTokens={usage.outputTokens}
								usedTokens={usage.used}
							/>
						) : null}
						<SpeechInput
							demoText={t("voice.demoText")}
							disabled={disabled || busy}
							labels={{
								start: t("voice.start"),
								stop: t("voice.stop"),
								demo: t("demo"),
							}}
							lang={locale}
							onTranscript={onValueChange}
						/>
						<PromptInputSubmit
							disabled={disabled || (!busy && !value.trim())}
							labels={{ submit: t("submit"), stop: t("stop") }}
							onStop={onStop}
							status={status}
						/>
					</div>
				</PromptInputFooter>
			</PromptInput>
			<p className="hidden text-center text-muted-foreground text-xs sm:block">
				{t("disclaimer")} · {t("shortcuts")}
			</p>
		</div>
	);
}
