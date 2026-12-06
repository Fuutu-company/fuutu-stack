"use client";

import { useChat } from "@ai-sdk/react";
import type { ChatMessageMetadata } from "@fuutu/ai/chat";
import {
	Alert,
	AlertDescription,
	AlertTitle,
	Button,
	cn,
	Textarea,
	TooltipProvider,
	useIsMobile,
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
	ThumbsDown,
	ThumbsUp,
	Volume2,
	Wallet,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import {
	lazy,
	Suspense,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { toast } from "sonner";
import { AudioPlayer } from "@/components/ai-elements/audio-player";
import {
	Conversation,
	ConversationContent,
	ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { Loader } from "@/components/ai-elements/loader";
import {
	Message,
	MessageAction,
	MessageActions,
	MessageBranchSelector,
	MessageContent,
} from "@/components/ai-elements/message";
import type { PromptInputMessage } from "@/components/ai-elements/prompt-input";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { Suggestion, Suggestions } from "@/components/ai-elements/suggestion";
import { isAiCreditsExhausted } from "@/lib/api-error";
import { client } from "@/utils/orpc";
import { OrpcChatTransport } from "../lib/chat-transport";
import type { HtmlArtifact } from "../lib/html-artifact";
import { textOf } from "../lib/to-ui-messages";
import { useReadAloud } from "../lib/use-read-aloud";
import {
	ChatComposer,
	type ChatUsage,
	isOn,
	modelSupports,
} from "./chat-composer";
import { ChatMessageParts } from "./chat-message-parts";
import type { ChatCapabilities, ChatSettings } from "./chat-types";

const ChatArtifactPanel = lazy(() => import("./chat-artifact-panel"));

const MODEL_STORAGE_KEY = "fuutu.chat.model";
/** The capabilities of the last message sent — a new chat starts with them. */
const CAPABILITIES_STORAGE_KEY = "fuutu.chat.capabilities";

/** Empty-state suggestions; some switch a capability on for the message. */
const SUGGESTIONS: ReadonlyArray<{
	key: string;
	capabilities?: ChatCapabilities;
}> = [
	{ key: "plan" },
	{ key: "search", capabilities: { search: true } },
	{ key: "image", capabilities: { image: true } },
	{ key: "html" },
	{ key: "time" },
	{ key: "rename" },
];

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

/** Known capability fields only (stored data and metadata are untrusted). */
function parseCapabilities(value: unknown): ChatCapabilities {
	if (!value || typeof value !== "object") return {};
	const raw = value as Record<string, unknown>;
	const reasoning = (["low", "medium", "high"] as const).find(
		(effort) => effort === raw.reasoning,
	);
	return {
		...(reasoning ? { reasoning } : {}),
		...(raw.search === true ? { search: true } : {}),
		...(raw.image === true ? { image: true } : {}),
	};
}

/**
 * The capabilities a conversation continues with: those of its last reply;
 * a new chat starts with the last choice (this browser), else none.
 */
function initialCapabilities(messages: UIMessage[]): ChatCapabilities {
	const last = messages.findLast((m) => m.role === "assistant");
	if (last) return parseCapabilities(metadataOf(last).capabilities);
	if (messages.length > 0) return {};
	try {
		const stored = window.localStorage.getItem(CAPABILITIES_STORAGE_KEY);
		return stored ? parseCapabilities(JSON.parse(stored)) : {};
	} catch {
		return {};
	}
}

function metadataOf(message: UIMessage): ChatMessageMetadata {
	return (message.metadata ?? {}) as ChatMessageMetadata;
}

function DemoBadge({ label }: { label: string }) {
	return (
		<span className="ml-1 rounded-full border border-dashed px-1.5 py-px font-medium text-[10px] text-muted-foreground uppercase tracking-wide">
			{label}
		</span>
	);
}

type ChatThreadProps = {
	/** The conversation, or null for a new chat (created on first send). */
	conversationId: string | null;
	initialMessages: UIMessage[];
	/** A first message to send right away (a new chat was just created). */
	pending?: (PromptInputMessage & { capabilities?: ChatCapabilities }) | null;
	onStartConversation: (
		message: PromptInputMessage & { capabilities?: ChatCapabilities },
	) => void;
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
	const locale = useLocale();
	const isMobile = useIsMobile();
	const reducedMotion = useReducedMotion();
	const readAloud = useReadAloud();
	const [input, setInput] = useState("");
	const [model, setModel] = useState(() => settings.models[0]?.id ?? "");
	const [capabilities, setCapabilities] = useState<ChatCapabilities>(
		() => pending?.capabilities ?? {},
	);
	const [editing, setEditing] = useState<{ id: string; text: string } | null>(
		null,
	);
	const [artifact, setArtifact] = useState<HtmlArtifact | null>(null);
	/** Thumbs up / down per message — demo: kept in this tab only. */
	const [feedback, setFeedback] = useState<Record<string, "up" | "down">>({});
	/** Earlier replies to a user message (regenerate), oldest first. */
	const [branches, setBranches] = useState<Record<string, UIMessage[]>>({});
	/** Which earlier reply is shown instead of the latest, per user message. */
	const [shownBranch, setShownBranch] = useState<Record<string, number>>({});
	const textareaRef = useRef<HTMLTextAreaElement | null>(null);

	useEffect(() => {
		setModel(readStoredModel(settings.models));
	}, [settings.models]);

	// After mount (storage is browser-only): the conversation's capabilities.
	const restored = useRef(false);
	useEffect(() => {
		if (restored.current || pending) return;
		restored.current = true;
		setCapabilities(initialCapabilities(initialMessages));
	}, [initialMessages, pending]);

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

	const currentModel =
		settings.models.find((m) => m.id === model) ?? settings.models[0];
	/** What is switched on, limited to what is offered and the model can do. */
	const effective = useMemo<ChatCapabilities>(() => {
		const next: ChatCapabilities = {};
		for (const option of settings.capabilities) {
			if (!isOn(capabilities, option.id)) continue;
			if (!modelSupports(currentModel, option.id)) continue;
			if (option.id === "reasoning") next.reasoning = capabilities.reasoning;
			else next[option.id] = true;
		}
		return next;
	}, [capabilities, currentModel, settings.capabilities]);
	const body = useMemo(
		() => ({ model, capabilities: effective }),
		[model, effective],
	);
	const busy = status === "submitted" || status === "streaming";

	const changeCapabilities = useCallback((next: ChatCapabilities) => {
		setCapabilities(next);
		try {
			window.localStorage.setItem(
				CAPABILITIES_STORAGE_KEY,
				JSON.stringify(next),
			);
		} catch {
			// Storage unavailable (private mode) — the choice lasts this visit.
		}
	}, []);

	// Send the first message of a chat that was created for it — once.
	// Deferred a task: StrictMode's simulated unmount stops the chat, which
	// would abort a request started in the first effect run.
	const pendingSent = useRef(false);
	useEffect(() => {
		if (!pending || !conversationId || pendingSent.current) return;
		const timer = window.setTimeout(() => {
			pendingSent.current = true;
			void sendMessage(
				{ text: pending.text, files: pending.files },
				{ body: { model, capabilities: pending.capabilities ?? effective } },
			);
		}, 0);
		return () => window.clearTimeout(timer);
	}, [pending, conversationId, sendMessage, model, effective]);

	const submit = useCallback(
		(message: PromptInputMessage, extra?: ChatCapabilities) => {
			if (busy || starting) return;
			const send = extra ? { ...effective, ...extra } : effective;
			if (extra) changeCapabilities({ ...capabilities, ...extra });
			setInput("");
			if (!conversationId) {
				onStartConversation({ ...message, capabilities: send });
				return;
			}
			clearError();
			lastEdit.current = null;
			void sendMessage(
				{ text: message.text, files: message.files },
				{ body: { model, capabilities: send } },
			);
		},
		[
			busy,
			starting,
			effective,
			capabilities,
			changeCapabilities,
			conversationId,
			onStartConversation,
			clearError,
			sendMessage,
			model,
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

	/** The user message a reply answers (its branch key). */
	const branchKeyOf = useCallback(
		(assistantId: string) => {
			const index = messages.findIndex((m) => m.id === assistantId);
			return messages.slice(0, index).findLast((m) => m.role === "user")?.id;
		},
		[messages],
	);

	/** Regenerate the last reply; the old one stays reachable as a branch. */
	const regenerateReply = useCallback(
		(message: UIMessage) => {
			const key = branchKeyOf(message.id);
			if (key) {
				setBranches((all) => ({
					...all,
					[key]: [...(all[key] ?? []), message],
				}));
				setShownBranch((all) => {
					const { [key]: _shown, ...rest } = all;
					return rest;
				});
			}
			readAloud.stop();
			retry();
		},
		[branchKeyOf, readAloud, retry],
	);

	const toggleFeedback = useCallback(
		(id: string, value: "up" | "down") => {
			setFeedback((all) => {
				if (all[id] === value) {
					const { [id]: _removed, ...rest } = all;
					return rest;
				}
				toast.success(t("message.feedbackThanks"));
				return { ...all, [id]: value };
			});
		},
		[t],
	);

	const usage = useMemo<ChatUsage | null>(() => {
		const last = messages.findLast(
			(m) => m.role === "assistant" && metadataOf(m).inputTokens !== undefined,
		);
		if (!last) return null;
		const { inputTokens = 0, outputTokens = 0 } = metadataOf(last);
		return { used: inputTokens + outputTokens, inputTokens, outputTokens };
	}, [messages]);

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
			capabilities={effective}
			capabilityOptions={settings.capabilities}
			model={model}
			models={settings.models}
			onEditLast={lastUser && !busy ? () => startEdit(lastUser) : undefined}
			onCapabilitiesChange={changeCapabilities}
			onModelChange={changeModel}
			onStop={() => void stop()}
			onSubmit={(message) => submit(message)}
			onValueChange={setInput}
			status={starting ? "submitted" : status}
			textareaRef={textareaRef}
			usage={usage}
			value={input}
		/>
	);

	if (empty) {
		return (
			<TooltipProvider>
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
					<Suggestions
						aria-label={t("suggestions.label")}
						className="max-w-3xl"
					>
						{SUGGESTIONS.filter(
							(s) =>
								!s.capabilities ||
								Object.keys(s.capabilities).every(
									(id) =>
										settings.capabilities.some((c) => c.id === id) &&
										modelSupports(currentModel, id as "search" | "image"),
								),
						).map(({ key, capabilities: extra }) => (
							<Suggestion
								disabled={starting}
								key={key}
								onClick={(text) => submit({ text, files: [] }, extra)}
								suggestion={t(`suggestions.${key}`)}
							/>
						))}
					</Suggestions>
				</div>
			</TooltipProvider>
		);
	}

	const panel = artifact ? (
		<Suspense fallback={null}>
			<ChatArtifactPanel
				artifact={artifact}
				className={isMobile ? "fixed inset-0 z-50 bg-card" : undefined}
				onClose={() => setArtifact(null)}
			/>
		</Suspense>
	) : null;

	return (
		<TooltipProvider>
			<div className="flex min-h-0 flex-1">
				<div className="flex min-w-0 flex-1 flex-col">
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
								const branchKey =
									message.role === "assistant"
										? branchKeyOf(message.id)
										: undefined;
								const earlier = branchKey ? (branches[branchKey] ?? []) : [];
								const total = earlier.length + 1;
								const shownIndex =
									branchKey && shownBranch[branchKey] !== undefined
										? (shownBranch[branchKey] as number)
										: total - 1;
								const shown =
									shownIndex < earlier.length
										? (earlier[shownIndex] as UIMessage)
										: message;
								const meta = metadataOf(shown);
								const reading = readAloud.speakingId === shown.id;
								return (
									<Message from={message.role} key={message.id}>
										<MessageContent>
											<ChatMessageParts
												message={shown}
												onApproval={(id, approved) =>
													void addToolApprovalResponse({ id, approved })
												}
												onOpenArtifact={setArtifact}
												streaming={streamingThis && shown === message}
											/>
										</MessageContent>
										{reading ? (
											<AudioPlayer
												labels={{
													title: t("audio.title"),
													pause: t("audio.pause"),
													resume: t("audio.resume"),
													stop: t("audio.stop"),
												}}
												onPause={readAloud.pause}
												onResume={readAloud.resume}
												onStop={readAloud.stop}
												paused={readAloud.paused}
												progress={readAloud.progress}
											/>
										) : null}
										{!streamingThis && !(isLast && busy) ? (
											<MessageActions
												className={
													message.role === "user"
														? "justify-end opacity-100 transition-opacity focus-within:opacity-100 md:opacity-0 md:group-hover:opacity-100"
														: "flex-wrap"
												}
											>
												{total > 1 && branchKey ? (
													<MessageBranchSelector
														index={shownIndex}
														labels={{
															previous: t("message.previousVersion"),
															next: t("message.nextVersion"),
															position: t("message.versionPosition", {
																index: shownIndex + 1,
																total,
															}),
														}}
														onBranchChange={(index) =>
															setShownBranch((all) => ({
																...all,
																[branchKey]: index,
															}))
														}
														title={t("message.versionsDemo")}
														total={total}
													/>
												) : null}
												<MessageAction
													label={t("message.copy")}
													onClick={() => void copy(shown)}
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
												{message.role === "assistant" ? (
													<>
														<MessageAction
															aria-pressed={feedback[shown.id] === "up"}
															className={cn(
																feedback[shown.id] === "up" && "text-primary",
															)}
															label={t("message.like")}
															onClick={() => toggleFeedback(shown.id, "up")}
															tooltip={`${t("message.like")} · ${t("message.feedbackDemo")}`}
														>
															<ThumbsUp className="size-3.5" />
														</MessageAction>
														<MessageAction
															aria-pressed={feedback[shown.id] === "down"}
															className={cn(
																feedback[shown.id] === "down" && "text-primary",
															)}
															label={t("message.dislike")}
															onClick={() => toggleFeedback(shown.id, "down")}
															tooltip={`${t("message.dislike")} · ${t("message.feedbackDemo")}`}
														>
															<ThumbsDown className="size-3.5" />
														</MessageAction>
														<MessageAction
															aria-pressed={reading}
															label={t("message.readAloud")}
															onClick={() =>
																reading
																	? readAloud.stop()
																	: readAloud.speak(
																			shown.id,
																			textOf(shown),
																			locale,
																		)
															}
															tooltip={
																readAloud.supported
																	? t("message.readAloud")
																	: `${t("message.readAloud")} · ${t("composer.demo")}`
															}
														>
															<Volume2 className="size-3.5" />
														</MessageAction>
													</>
												) : null}
												{message.role === "assistant" && isLast && !busy ? (
													<MessageAction
														label={t("message.regenerate")}
														onClick={() => regenerateReply(message)}
														tooltip={t("message.regenerate")}
													>
														<RefreshCw className="size-3.5" />
													</MessageAction>
												) : null}
												{message.role === "assistant" && meta.demo ? (
													<DemoBadge label={t("composer.demo")} />
												) : null}
											</MessageActions>
										) : null}
									</Message>
								);
							})}
							{status === "submitted" && lastMessage?.role === "user" ? (
								<Message from="assistant">
									<MessageContent className="flex-row items-center gap-2">
										<Loader label={t("reasoning.thinking")} />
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
											{settings.creditsHref ? (
												<>
													<span>{t("creditsExhausted")}</span>
													<Button asChild className="self-start" size="sm">
														<Link href={settings.creditsHref}>
															{t("errors.creditsAction")}
														</Link>
													</Button>
												</>
											) : (
												<span data-testid="chat-credits-member-hint">
													{t("creditsExhaustedMember")}
												</span>
											)}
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
					<div className="mx-auto w-full max-w-3xl px-4 pt-2 pb-4">
						{composer}
					</div>
				</div>
				{panel && !isMobile ? (
					<div className="hidden w-[45%] min-w-80 max-w-2xl shrink-0 border-l md:block">
						{panel}
					</div>
				) : (
					panel
				)}
			</div>
		</TooltipProvider>
	);
}
