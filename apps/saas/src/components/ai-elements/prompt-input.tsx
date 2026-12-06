"use client";

/*
 * Adapted from AI Elements `prompt-input` (vercel/ai-elements, Apache-2.0).
 * Kit changes: imports from @fuutu/ui; trimmed to the composer the chat
 * uses (local attachments, textarea, footer, buttons, submit/stop, select);
 * no provider, referenced sources, screenshot, hover-card or command
 * parts (and their cmdk / hover-card dependencies); `crypto.randomUUID`
 * instead of nanoid; errors are reported as codes and every label is
 * passed in translated by the caller.
 */

import {
	cn,
	InputGroup,
	InputGroupAddon,
	InputGroupButton,
	InputGroupTextarea,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
	Spinner,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@fuutu/ui";
import type { ChatStatus, FileUIPart } from "ai";
import { ArrowUpIcon, SquareIcon } from "lucide-react";
import type {
	ChangeEventHandler,
	ClipboardEventHandler,
	ComponentProps,
	FormEvent,
	FormEventHandler,
	HTMLAttributes,
	KeyboardEventHandler,
	MouseEvent,
	ReactNode,
	RefObject,
} from "react";
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";

/**
 * Reads a picked file as a data URL. Straight from the File — fetching
 * the preview's `blob:` URL would be blocked by the app's CSP
 * (`connect-src` has no `blob:`), and the API only accepts data URLs.
 */
const readAsDataUrl = (file: Blob): Promise<string | null> =>
	new Promise((resolve) => {
		const reader = new FileReader();
		reader.addEventListener("loadend", () =>
			resolve(typeof reader.result === "string" ? reader.result : null),
		);
		reader.addEventListener("error", () => resolve(null));
		reader.readAsDataURL(file);
	});

export type PromptInputFile = FileUIPart & { id: string };

export interface AttachmentsContext {
	files: PromptInputFile[];
	add: (files: File[] | FileList) => void;
	remove: (id: string) => void;
	clear: () => void;
	openFileDialog: () => void;
	fileInputRef: RefObject<HTMLInputElement | null>;
}

const LocalAttachmentsContext = createContext<AttachmentsContext | null>(null);

export const usePromptInputAttachments = () => {
	const context = useContext(LocalAttachmentsContext);
	if (!context) {
		throw new Error(
			"usePromptInputAttachments must be used within PromptInput",
		);
	}
	return context;
};

export interface PromptInputMessage {
	text: string;
	files: FileUIPart[];
}

export type PromptInputErrorCode = "max_files" | "max_file_size" | "accept";

export type PromptInputProps = Omit<
	HTMLAttributes<HTMLFormElement>,
	"onSubmit" | "onError"
> & {
	/** e.g. "image/*,application/pdf"; undefined accepts any type. */
	accept?: string;
	multiple?: boolean;
	maxFiles?: number;
	/** Bytes per file. */
	maxFileSize?: number;
	/** Translated accessible name of the hidden file input. */
	fileInputLabel: string;
	onError?: (code: PromptInputErrorCode) => void;
	onSubmit: (
		message: PromptInputMessage,
		event: FormEvent<HTMLFormElement>,
	) => void | Promise<void>;
	/** Extra class names for the input group (the visible box). */
	groupClassName?: string;
	/** Accept files dropped anywhere on the page, not only on the input. */
	globalDrop?: boolean;
};

export const PromptInput = ({
	className,
	groupClassName,
	accept,
	multiple,
	maxFiles,
	maxFileSize,
	fileInputLabel,
	onError,
	onSubmit,
	globalDrop,
	children,
	...props
}: PromptInputProps) => {
	const [dragging, setDragging] = useState(false);
	const inputRef = useRef<HTMLInputElement | null>(null);
	const formRef = useRef<HTMLFormElement | null>(null);
	const [files, setFiles] = useState<PromptInputFile[]>([]);
	const filesRef = useRef(files);
	/** The picked File per attachment id — read when the message is sent. */
	const blobs = useRef(new Map<string, File>());

	useEffect(() => {
		filesRef.current = files;
	}, [files]);

	const matchesAccept = useCallback(
		(file: File) => {
			if (!accept?.trim()) return true;
			return accept
				.split(",")
				.map((s) => s.trim())
				.filter(Boolean)
				.some((pattern) =>
					pattern.endsWith("/*")
						? file.type.startsWith(pattern.slice(0, -1))
						: file.type === pattern,
				);
		},
		[accept],
	);

	const add = useCallback(
		(fileList: File[] | FileList) => {
			const incoming = [...fileList];
			const accepted = incoming.filter(matchesAccept);
			if (incoming.length && accepted.length === 0) {
				onError?.("accept");
				return;
			}
			const sized = accepted.filter((f) =>
				maxFileSize ? f.size <= maxFileSize : true,
			);
			if (accepted.length > 0 && sized.length === 0) {
				onError?.("max_file_size");
				return;
			}
			const capacity =
				typeof maxFiles === "number"
					? Math.max(0, maxFiles - filesRef.current.length)
					: undefined;
			const capped =
				typeof capacity === "number" ? sized.slice(0, capacity) : sized;
			if (typeof capacity === "number" && sized.length > capacity) {
				onError?.("max_files");
			}
			if (capped.length === 0) return;
			const added = capped.map((file) => {
				const id = crypto.randomUUID();
				blobs.current.set(id, file);
				return {
					filename: file.name,
					id,
					mediaType: file.type,
					type: "file" as const,
					url: URL.createObjectURL(file),
				};
			});
			setFiles((prev) => [...prev, ...added]);
		},
		[matchesAccept, maxFiles, maxFileSize, onError],
	);

	const remove = useCallback(
		(id: string) =>
			setFiles((prev) => {
				const found = prev.find((file) => file.id === id);
				if (found?.url) URL.revokeObjectURL(found.url);
				blobs.current.delete(id);
				return prev.filter((file) => file.id !== id);
			}),
		[],
	);

	const clear = useCallback(
		() =>
			setFiles((prev) => {
				for (const file of prev) {
					if (file.url) URL.revokeObjectURL(file.url);
				}
				blobs.current.clear();
				return [];
			}),
		[],
	);

	const openFileDialog = useCallback(() => inputRef.current?.click(), []);

	useEffect(() => {
		const target: HTMLElement | Document | null = globalDrop
			? document
			: formRef.current;
		if (!target) return;
		// dragenter / dragleave fire per child element: count the depth.
		let depth = 0;
		const hasFiles = (e: DragEvent) =>
			e.dataTransfer?.types?.includes("Files") === true;
		const onDragEnter = (e: Event) => {
			if (!hasFiles(e as DragEvent)) return;
			depth += 1;
			setDragging(true);
		};
		const onDragLeave = (e: Event) => {
			if (!hasFiles(e as DragEvent)) return;
			depth = Math.max(0, depth - 1);
			if (depth === 0) setDragging(false);
		};
		const onDragOver = (e: Event) => {
			if (hasFiles(e as DragEvent)) e.preventDefault();
		};
		const onDrop = (e: Event) => {
			const event = e as DragEvent;
			if (hasFiles(event)) event.preventDefault();
			depth = 0;
			setDragging(false);
			if (event.dataTransfer?.files && event.dataTransfer.files.length > 0) {
				add(event.dataTransfer.files);
			}
		};
		target.addEventListener("dragenter", onDragEnter);
		target.addEventListener("dragleave", onDragLeave);
		target.addEventListener("dragover", onDragOver);
		target.addEventListener("drop", onDrop);
		return () => {
			target.removeEventListener("dragenter", onDragEnter);
			target.removeEventListener("dragleave", onDragLeave);
			target.removeEventListener("dragover", onDragOver);
			target.removeEventListener("drop", onDrop);
		};
	}, [add, globalDrop]);

	useEffect(
		() => () => {
			for (const file of filesRef.current) {
				if (file.url) URL.revokeObjectURL(file.url);
			}
		},
		[],
	);

	const handleChange: ChangeEventHandler<HTMLInputElement> = useCallback(
		(event) => {
			if (event.currentTarget.files) add(event.currentTarget.files);
			// Allows selecting a file again after removing it.
			event.currentTarget.value = "";
		},
		[add],
	);

	const attachments = useMemo<AttachmentsContext>(
		() => ({
			add,
			clear,
			fileInputRef: inputRef,
			files,
			openFileDialog,
			remove,
		}),
		[files, add, remove, clear, openFileDialog],
	);

	const handleSubmit: FormEventHandler<HTMLFormElement> = useCallback(
		async (event) => {
			event.preventDefault();
			const text = String(
				new FormData(event.currentTarget).get("message") ?? "",
			);
			const converted: FileUIPart[] = [];
			for (const { id, ...item } of files) {
				const blob = blobs.current.get(id);
				const url = blob ? await readAsDataUrl(blob) : null;
				// A file that cannot be read is left out, never sent as blob:.
				if (url) converted.push({ ...item, url });
			}
			try {
				await onSubmit({ files: converted, text }, event);
				clear();
			} catch {
				// Keep the input so the user can retry.
			}
		},
		[files, onSubmit, clear],
	);

	return (
		<LocalAttachmentsContext.Provider value={attachments}>
			<input
				accept={accept}
				aria-label={fileInputLabel}
				className="hidden"
				multiple={multiple}
				onChange={handleChange}
				ref={inputRef}
				type="file"
			/>
			<form
				className={cn("w-full", className)}
				onSubmit={handleSubmit}
				ref={formRef}
				{...props}
			>
				<InputGroup
					className={cn(
						"overflow-hidden transition-[box-shadow,border-color] motion-reduce:transition-none",
						dragging && "border-primary ring-[3px] ring-ring/30",
						groupClassName,
					)}
					data-dragging={dragging ? "" : undefined}
				>
					{children}
				</InputGroup>
			</form>
		</LocalAttachmentsContext.Provider>
	);
};

export type PromptInputTextareaProps = ComponentProps<
	typeof InputGroupTextarea
>;

export const PromptInputTextarea = ({
	onKeyDown,
	className,
	...props
}: PromptInputTextareaProps) => {
	const attachments = usePromptInputAttachments();
	const [isComposing, setIsComposing] = useState(false);

	const handleKeyDown: KeyboardEventHandler<HTMLTextAreaElement> = useCallback(
		(e) => {
			onKeyDown?.(e);
			if (e.defaultPrevented) return;
			if (e.key === "Enter") {
				if (isComposing || e.nativeEvent.isComposing || e.shiftKey) return;
				e.preventDefault();
				const { form } = e.currentTarget;
				const submit = form?.querySelector(
					'button[type="submit"]',
				) as HTMLButtonElement | null;
				if (submit?.disabled) return;
				form?.requestSubmit();
			}
			// Backspace in an empty textarea removes the last attachment.
			if (
				e.key === "Backspace" &&
				e.currentTarget.value === "" &&
				attachments.files.length > 0
			) {
				e.preventDefault();
				const last = attachments.files.at(-1);
				if (last) attachments.remove(last.id);
			}
		},
		[onKeyDown, isComposing, attachments],
	);

	const handlePaste: ClipboardEventHandler<HTMLTextAreaElement> = useCallback(
		(event) => {
			const files: File[] = [];
			for (const item of event.clipboardData?.items ?? []) {
				if (item.kind !== "file") continue;
				const file = item.getAsFile();
				if (file) files.push(file);
			}
			if (files.length > 0) {
				event.preventDefault();
				attachments.add(files);
			}
		},
		[attachments],
	);

	return (
		<InputGroupTextarea
			className={cn("field-sizing-content max-h-48 min-h-14", className)}
			name="message"
			onCompositionEnd={() => setIsComposing(false)}
			onCompositionStart={() => setIsComposing(true)}
			onKeyDown={handleKeyDown}
			onPaste={handlePaste}
			{...props}
		/>
	);
};

export type PromptInputHeaderProps = Omit<
	ComponentProps<typeof InputGroupAddon>,
	"align"
>;

export const PromptInputHeader = ({
	className,
	...props
}: PromptInputHeaderProps) => (
	<InputGroupAddon
		align="block-end"
		className={cn("order-first flex-wrap gap-1", className)}
		{...props}
	/>
);

export type PromptInputFooterProps = Omit<
	ComponentProps<typeof InputGroupAddon>,
	"align"
>;

export const PromptInputFooter = ({
	className,
	...props
}: PromptInputFooterProps) => (
	<InputGroupAddon
		align="block-end"
		className={cn("justify-between gap-1", className)}
		{...props}
	/>
);

export type PromptInputToolsProps = HTMLAttributes<HTMLDivElement>;

export const PromptInputTools = ({
	className,
	...props
}: PromptInputToolsProps) => (
	<div
		className={cn("flex min-w-0 items-center gap-1", className)}
		{...props}
	/>
);

export type PromptInputButtonProps = ComponentProps<typeof InputGroupButton> & {
	/** Translated tooltip; also the accessible name of an icon button. */
	tooltip?: ReactNode;
};

export const PromptInputButton = ({
	variant = "ghost",
	size = "icon-sm",
	tooltip,
	...props
}: PromptInputButtonProps) => {
	const button = (
		<InputGroupButton size={size} type="button" variant={variant} {...props} />
	);
	if (!tooltip) return button;
	return (
		<Tooltip>
			<TooltipTrigger asChild>{button}</TooltipTrigger>
			<TooltipContent side="top">{tooltip}</TooltipContent>
		</Tooltip>
	);
};

// `status` is the chat's, not the Button's own pending status.
export type PromptInputSubmitProps = Omit<
	ComponentProps<typeof InputGroupButton>,
	"status"
> & {
	status?: ChatStatus;
	onStop?: () => void;
	/** Translated accessible names. */
	labels: { submit: string; stop: string };
};

export const PromptInputSubmit = ({
	className,
	variant = "default",
	size = "icon-sm",
	status,
	onStop,
	onClick,
	labels,
	children,
	...props
}: PromptInputSubmitProps) => {
	const isGenerating = status === "submitted" || status === "streaming";

	let icon = <ArrowUpIcon className="size-4" />;
	if (status === "submitted") icon = <Spinner aria-hidden />;
	else if (status === "streaming") icon = <SquareIcon className="size-3.5" />;

	const handleClick = useCallback(
		(e: MouseEvent<HTMLButtonElement>) => {
			if (isGenerating && onStop) {
				e.preventDefault();
				onStop();
				return;
			}
			onClick?.(e);
		},
		[isGenerating, onStop, onClick],
	);

	return (
		<InputGroupButton
			aria-label={isGenerating ? labels.stop : labels.submit}
			className={cn("rounded-full", className)}
			onClick={handleClick}
			size={size}
			type={isGenerating && onStop ? "button" : "submit"}
			variant={variant}
			{...props}
		>
			{children ?? icon}
		</InputGroupButton>
	);
};

export const PromptInputSelect = (props: ComponentProps<typeof Select>) => (
	<Select {...props} />
);

export const PromptInputSelectTrigger = ({
	className,
	...props
}: ComponentProps<typeof SelectTrigger>) => (
	<SelectTrigger
		className={cn(
			"h-8 border-none bg-transparent font-medium text-muted-foreground shadow-none transition-colors",
			"hover:bg-accent hover:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground",
			className,
		)}
		{...props}
	/>
);

export const PromptInputSelectContent = (
	props: ComponentProps<typeof SelectContent>,
) => <SelectContent {...props} />;

export const PromptInputSelectItem = (
	props: ComponentProps<typeof SelectItem>,
) => <SelectItem {...props} />;

export const PromptInputSelectValue = (
	props: ComponentProps<typeof SelectValue>,
) => <SelectValue {...props} />;
