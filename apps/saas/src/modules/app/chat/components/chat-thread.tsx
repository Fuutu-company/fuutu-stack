"use client";

import { useChat } from "@ai-sdk/react";
import {
	Alert,
	AlertDescription,
	AlertTitle,
	Button,
	Textarea,
} from "@fuutu/ui";
import { ORPCError } from "@orpc/client";
import {
	type FileUIPart,
	lastAssistantMessageIsCompleteWithApprovalResponses,
	type UIMessage,
} from "ai";
import {
	AlertCircle,
	Copy,
	Pencil,
	RefreshCw,
	Sparkles,
	Wallet,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { toast } from "sonner";
import {
	Conversation,
	ConversationContent,
	ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import {
	Message,
	MessageAction,
	MessageActions,
	MessageContent,
} from "@/components/ai-elements/message";
import type { PromptInputMessage } from "@/components/ai-elements/prompt-input";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { Suggestion, Suggestions } from "@/components/ai-elements/suggestion";
import { isAiCreditsExhausted } from "@/lib/api-error";
import { client } from "@/utils/orpc";
import { OrpcChatTransport } from "../lib/chat-transport";
import { textOf } from "../lib/to-ui-messages";
import { ChatComposer } from "./chat-composer";
import { ChatMessageParts } from "./chat-message-parts";
import type { ChatSettings } from "./chat-types";

const MODEL_STORAGE_KEY = "fuutu.chat.model";
const SUGGESTIONS = ["code", "explain", "time", "rename"] as const;

const transport = new OrpcChatTransport((input, { signal }) =>
	client.chat.messages.send(input, { signal }),
);

function subscribeReducedMotion(onChange: () => void) {
	const query = window.matchMedia("(prefers-reduced-motion: reduce)");
	query.addEventListener("change", onChange);
	return () => query.removeEventListener("change", onChange);
}

/** `prefers-reduced-motion: reduce` — false on the server. */
function useReducedMotion(): boolean {
	return useSyncExternalStore(
		subscribeReducedMotion,
		() => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
		() => false,
	);
}

function readStoredModel(models: ChatSettings["models"]): string {
	const fallback = models[0]?.id ?? "";
	try {
		const stored = window.localStorage.getItem(MODEL_STORAGE_KEY);
		return stored && models.some((m) => m.id === stored) ? stored : fallback;
	} catch {
		return fallback;
	}
}

type ChatThreadProps = {
	/** The conversation, or null for a new chat (created on first send). */
	conversationId: string | null;
	initialMessages: UIMessage[];
	/** A first message to send right away (a new chat was just created). */
	pending?: PromptInputMessage | null;
	onStartConversation: (message: PromptInputMessage) => void;
	/** A reply finished — the title or order of conversations may change. */
	onReplyFinished: () => void;
	starting?: boolean;
	settings: ChatSettings;
};

/** One conversation: messages, streaming, tools, approvals and the composer. */
export function ChatThread({
	conversationId,
	initialMessages,
	pending,
	onStartConversation,
	onReplyFinished,
	starting,
	settings,
}: ChatThreadProps) {
	const t = useTranslations("chat");
	const reducedMotion = useReducedMotion();
	const [input, setInput] = useState("");
	const [model, setModel] = useState(() => settings.models[0]?.id ?? "");
	const [editing, setEditing] = useState<{ id: string; text: string } | null>(
		null,
	);
	const textareaRef = useRef<HTMLTextAreaElement | null>(null);

	useEffect(() => {
		setModel(readStoredModel(settings.models));
	}, [settings.models]);

	/**
	 * The last edit until its reply has finished. The server keeps the old
	 * tail until an edit produced a reply, so a retry re-sends the edit — a
	 * plain regenerate would answer the old message.
	 */
	const lastEdit = useRef<{
		id: string;
		text: string;
		files: FileUIPart[];
	} | null>(null);

	const {
		messages,
		sendMessage,
		regenerate,
		stop,
		status,
		error,
		clearError,
		addToolApprovalResponse,
	} = useChat({
		id: conversationId ?? "new-chat",
		messages: initialMessages,
		transport,
		sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
		onFinish: ({ isError }) => {
			if (!isError) lastEdit.current = null;
			onReplyFinished();
		},
	});

	const body = useMemo(() => ({ model }), [model]);
	const busy = status === "submitted" || status === "streaming";

	// Send the first message of a chat that was created for it — once.
	// Deferred a task: StrictMode's simulated unmount stops the chat, which
	// would abort a request started in the first effect run.
	const pendingSent = useRef(false);
	useEffect(() => {
		if (!pending || !conversationId || pendingSent.current) return;
		const timer = window.setTimeout(() => {
			pendingSent.current = true;
			void sendMessage({ text: pending.text, files: pending.files }, { body });
		}, 0);
		return () => window.clearTimeout(timer);
	}, [pending, conversationId, sendMessage, body]);

	const submit = useCallback(
		(message: PromptInputMessage) => {
			if (busy || starting) return;
			setInput("");
			if (!conversationId) {
				onStartConversation(message);
				return;
			}
			clearError();
			lastEdit.current = null;
			void sendMessage({ text: message.text, files: message.files }, { body });
		},
		[
			busy,
			starting,
			conversationId,
			onStartConversation,
			clearError,
			sendMessage,
			body,
		],
	);

	const changeModel = useCallback((next: string) => {
		setModel(next);
		try {
			window.localStorage.setItem(MODEL_STORAGE_KEY, next);
		} catch {
			// Storage unavailable (private mode) — the choice lasts this visit.
		}
	}, []);

	const lastUser = messages.findLast((m) => m.role === "user");
	const lastMessage = messages.at(-1);

	const startEdit = useCallback((message: UIMessage) => {
		setEditing({ id: message.id, text: textOf(message) });
	}, []);

	const saveEdit = useCallback(() => {
		if (!editing?.text.trim()) return;
		const original = messages.find((m) => m.id === editing.id);
		const files = (original?.parts ?? []).filter(
			(p): p is FileUIPart => p.type === "file",
		);
		setEditing(null);
		clearError();
		lastEdit.current = { id: editing.id, text: editing.text, files };
		void sendMessage(
			{ text: editing.text, files, messageId: editing.id },
			{ body },
		);
	}, [editing, messages, clearError, sendMessage, body]);

	const copy = useCallback(
		async (message: UIMessage) => {
			try {
				await navigator.clipboard.writeText(textOf(message));
				toast.success(t("message.copied"));
			} catch {
				toast.error(t("errors.generic"));
			}
		},
		[t],
	);

	const retry = useCallback(() => {
		clearError();
		const edit = lastEdit.current;
		if (edit) {
			void sendMessage(
				{ text: edit.text, files: edit.files, messageId: edit.id },
				{ body },
			);
			return;
		}
		void regenerate({ body });
	}, [clearError, regenerate, sendMessage, body]);

	const creditsExhausted = isAiCreditsExhausted(error);
	const conflictReason =
		error instanceof ORPCError && error.code === "CONFLICT"
			? (error.data as { reason?: string } | undefined)?.reason
			: undefined;
	// Another reply is still running (another tab, a quick stop → edit):
	// retryable. Any other conflict ends the conversation.
	const busyConflict = conflictReason === "reply-in-progress";
	const conflict =
		error instanceof ORPCError && error.code === "CONFLICT" && !busyConflict;
	const empty = messages.length === 0 && !pending;

	const composer = (
		<ChatComposer
			attachmentTypes={settings.attachmentTypes}
			disabled={starting || conflict}
			maxAttachmentBytes={settings.maxAttachmentBytes}
			model={model}
			models={settings.models}
			onEditLast={lastUser && !busy ? () => startEdit(lastUser) : undefined}
			onModelChange={changeModel}
			onStop={() => void stop()}
			onSubmit={submit}
			onValueChange={setInput}
			status={starting ? "submitted" : status}
			textareaRef={textareaRef}
			value={input}
		/>
	);

	if (empty) {
		return (
			<div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-6 overflow-y-auto px-4 py-8">
				<div className="space-y-2 text-center">
					<Sparkles className="mx-auto size-6 text-area-ai-foreground" />
					<h2 className="font-bold font-heading text-2xl tracking-heading">
						{t("emptyState.title")}
					</h2>
					<p className="text-muted-foreground text-sm">
						{t("emptyState.description")}
					</p>
				</div>
				<div className="w-full max-w-3xl">{composer}</div>
				<Suggestions aria-label={t("suggestions.label")} className="max-w-3xl">
					{SUGGESTIONS.map((key) => (
						<Suggestion
							disabled={starting}
							key={key}
							onClick={(text) => submit({ text, files: [] })}
							suggestion={t(`suggestions.${key}`)}
						/>
					))}
				</Suggestions>
			</div>
		);
	}

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<Conversation
				className="min-h-0"
				initial={reducedMotion ? "instant" : "smooth"}
				resize={reducedMotion ? "instant" : "smooth"}
			>
				<ConversationContent className="mx-auto w-full max-w-3xl gap-6 px-4 py-6">
					{messages.map((message) => {
						const isLast = message.id === lastMessage?.id;
						const streamingThis = isLast && status === "streaming";
						if (editing?.id === message.id) {
							return (
								<form
									className="ml-auto flex w-full max-w-[85%] flex-col gap-2"
									key={message.id}
									onSubmit={(e) => {
										e.preventDefault();
										saveEdit();
									}}
								>
									<Textarea
										aria-label={t("message.editLabel")}
										autoFocus
										className="min-h-20 rounded-2xl"
										onChange={(e) =>
											setEditing({
												id: message.id,
												text: e.currentTarget.value,
											})
										}
										onKeyDown={(e) => {
											if (e.key === "Escape") setEditing(null);
											if (e.key === "Enter" && !e.shiftKey) {
												e.preventDefault();
												saveEdit();
											}
										}}
										value={editing.text}
									/>
									<div className="flex justify-end gap-2">
										<Button
											onClick={() => setEditing(null)}
											size="sm"
											type="button"
											variant="outline"
										>
											{t("message.cancelEdit")}
										</Button>
										<Button
											disabled={!editing.text.trim()}
											size="sm"
											type="submit"
										>
											{t("message.saveEdit")}
										</Button>
									</div>
								</form>
							);
						}
						return (
							<Message from={message.role} key={message.id}>
								<MessageContent>
									<ChatMessageParts
										message={message}
										onApproval={(id, approved) =>
											void addToolApprovalResponse({ id, approved })
										}
										streaming={streamingThis}
									/>
								</MessageContent>
								{!streamingThis && !(isLast && busy) ? (
									<MessageActions
										className={
											message.role === "user"
												? "justify-end opacity-100 transition-opacity focus-within:opacity-100 md:opacity-0 md:group-hover:opacity-100"
												: undefined
										}
									>
										<MessageAction
											label={t("message.copy")}
											onClick={() => void copy(message)}
											tooltip={t("message.copy")}
										>
											<Copy className="size-3.5" />
										</MessageAction>
										{message.role === "user" && !busy ? (
											<MessageAction
												label={t("message.edit")}
												onClick={() => startEdit(message)}
												tooltip={t("message.edit")}
											>
												<Pencil className="size-3.5" />
											</MessageAction>
										) : null}
										{message.role === "assistant" && isLast && !busy ? (
											<MessageAction
												label={t("message.regenerate")}
												onClick={retry}
												tooltip={t("message.regenerate")}
											>
												<RefreshCw className="size-3.5" />
											</MessageAction>
										) : null}
									</MessageActions>
								) : null}
							</Message>
						);
					})}
					{status === "submitted" && lastMessage?.role === "user" ? (
						<Message from="assistant">
							<MessageContent>
								<Shimmer>{t("reasoning.thinking")}</Shimmer>
							</MessageContent>
						</Message>
					) : null}
					{error ? (
						creditsExhausted ? (
							<Alert>
								<Wallet className="size-4" />
								<AlertTitle>{t("errors.creditsTitle")}</AlertTitle>
								<AlertDescription className="flex flex-col gap-3">
									<span>{t("creditsExhausted")}</span>
									<Button asChild className="self-start" size="sm">
										<Link href={settings.creditsHref}>
											{t("errors.creditsAction")}
										</Link>
									</Button>
								</AlertDescription>
							</Alert>
						) : (
							<Alert variant="destructive">
								<AlertCircle className="size-4" />
								<AlertTitle>
									{conflict
										? t("errors.conflict")
										: busyConflict
											? t("errors.busy")
											: t("errors.generic")}
								</AlertTitle>
								{!conflict ? (
									<AlertDescription>
										<Button
											className="mt-2"
											onClick={retry}
											size="sm"
											variant="outline"
										>
											<RefreshCw className="size-3.5" />
											{t("errors.retry")}
										</Button>
									</AlertDescription>
								) : null}
							</Alert>
						)
					) : null}
				</ConversationContent>
				<ConversationScrollButton aria-label={t("scrollToBottom")} />
			</Conversation>
			<div className="mx-auto w-full max-w-3xl px-4 pt-2 pb-4">{composer}</div>
		</div>
	);
}
