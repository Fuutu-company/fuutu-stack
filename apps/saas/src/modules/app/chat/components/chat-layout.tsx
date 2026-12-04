"use client";

import { createLogger } from "@fuutu/logs";
import {
	Button,
	cn,
	Sheet,
	SheetContent,
	SheetTitle,
	Skeleton,
} from "@fuutu/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PanelLeft, SquarePen } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import type { PromptInputMessage } from "@/components/ai-elements/prompt-input";
import { useFullOrganization } from "@/modules/app/organizations/use-full-organization";
import { client, orpc } from "@/utils/orpc";
import { toUIMessages } from "../lib/to-ui-messages";
import { ChatHistory } from "./chat-history";
import { ChatThread } from "./chat-thread";
import type { ChatSettings } from "./chat-types";

const log = createLogger({ scope: "chat-layout" });

const HISTORY_OPEN_KEY = "fuutu.chat.history-open";
/** Messages loaded when a conversation opens (the API's page cap). */
const MESSAGE_PAGE = 100;

const fullOrgSchema = z.object({ id: z.string() });

type ChatLayoutProps = {
	slug?: string;
	settings: ChatSettings;
};

/**
 * The AI chat: full height inside the app shell, conversation history on
 * the left (a sheet on phones), the thread with a centred composer. The
 * open conversation is in the URL (`?c=<id>`) so a reload keeps it.
 */
export function ChatLayout({ slug, settings }: ChatLayoutProps) {
	const t = useTranslations("chat");
	const queryClient = useQueryClient();
	const pathname = usePathname();
	const searchParams = useSearchParams();

	// Personal route (no `slug`): the user's own chat on personal credits.
	// Org route: the org in the URL — never the session's active org, so a
	// stale one cannot turn the personal chat into an org chat.
	const parsedOrg = fullOrgSchema.safeParse(useFullOrganization(slug).data);
	const organizationId = slug && parsedOrg.success ? parsedOrg.data.id : null;
	// Org route: nothing loads or is created until the org has resolved —
	// otherwise the first requests would run in the personal scope.
	const scopeReady = !slug || organizationId !== null;

	const activeId = searchParams.get("c");
	const [historyOpen, setHistoryOpen] = useState(true);
	const [sheetOpen, setSheetOpen] = useState(false);
	const [pending, setPending] = useState<{
		id: string;
		message: PromptInputMessage;
	} | null>(null);

	useEffect(() => {
		try {
			setHistoryOpen(window.localStorage.getItem(HISTORY_OPEN_KEY) !== "0");
		} catch {
			// Storage unavailable — keep the default.
		}
	}, []);

	const toggleHistory = useCallback(() => {
		setHistoryOpen((open) => {
			try {
				window.localStorage.setItem(HISTORY_OPEN_KEY, open ? "0" : "1");
			} catch {
				// Storage unavailable — the choice lasts this visit.
			}
			return !open;
		});
	}, []);

	// The History API (not the router): Next keeps `useSearchParams` in
	// sync without re-rendering the page on the server.
	const setActive = useCallback(
		(id: string | null) => {
			const params = new URLSearchParams(searchParams.toString());
			if (id) params.set("c", id);
			else params.delete("c");
			const query = params.toString();
			window.history.pushState(
				null,
				"",
				query ? `${pathname}?${query}` : pathname,
			);
			setSheetOpen(false);
		},
		[pathname, searchParams],
	);

	const listInput = useMemo(
		() => (organizationId ? { organizationId } : {}),
		[organizationId],
	);
	const listKey = orpc.chat.conversations.list.key({ input: listInput });

	const conversationsQuery = useQuery({
		...orpc.chat.conversations.list.queryOptions({ input: listInput }),
		enabled: scopeReady,
	});
	const conversations = conversationsQuery.data?.items ?? [];

	const messagesQuery = useQuery({
		...orpc.chat.messages.list.queryOptions({
			input: { conversationId: activeId ?? "", limit: MESSAGE_PAGE },
		}),
		enabled: Boolean(activeId) && pending?.id !== activeId,
		staleTime: Number.POSITIVE_INFINITY,
		refetchOnWindowFocus: false,
	});

	const refreshList = useCallback(() => {
		void queryClient.invalidateQueries({ queryKey: listKey });
	}, [queryClient, listKey]);

	const createConversation = useMutation({
		mutationFn: async () => {
			if (!scopeReady) throw new Error("organization not loaded");
			return client.chat.conversations.create(
				organizationId ? { organizationId } : {},
			);
		},
		onError: (error) => {
			log.error("create conversation failed", { error });
			toast.error(t("sendError"));
		},
	});

	const deleteConversation = useMutation({
		mutationFn: (id: string) =>
			client.chat.conversations.delete({ conversationId: id }),
		onSuccess: (_data, id) => {
			refreshList();
			queryClient.removeQueries({
				queryKey: orpc.chat.messages.list.key({
					input: { conversationId: id, limit: MESSAGE_PAGE },
				}),
			});
			if (activeId === id) setActive(null);
			toast.success(t("conversationDeleted"));
		},
		onError: (error) => {
			log.error("delete conversation failed", { error });
			toast.error(t("deleteError"));
		},
	});

	const startConversation = useCallback(
		(message: PromptInputMessage) => {
			createConversation.mutate(undefined, {
				onSuccess: (conversation) => {
					setPending({ id: conversation.id, message });
					refreshList();
					setActive(conversation.id);
				},
			});
		},
		[createConversation, refreshList, setActive],
	);

	const newChat = useCallback(() => setActive(null), [setActive]);

	// ⌘/Ctrl + Shift + O — new chat (as in ChatGPT).
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (
				(e.metaKey || e.ctrlKey) &&
				e.shiftKey &&
				e.key.toLowerCase() === "o"
			) {
				e.preventDefault();
				newChat();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [newChat]);

	const activeTitle = conversations.find((c) => c.id === activeId)?.title;
	const isPendingThread = pending !== null && pending.id === activeId;
	const loadingThread =
		Boolean(activeId) && !isPendingThread && messagesQuery.isPending;
	const initialMessages = useMemo(
		() =>
			isPendingThread ? [] : toUIMessages(messagesQuery.data?.items ?? []),
		[isPendingThread, messagesQuery.data],
	);

	const history = (
		<ChatHistory
			activeId={activeId}
			conversations={conversations}
			loading={conversationsQuery.isPending}
			onDelete={(id) => deleteConversation.mutate(id)}
			onNew={newChat}
			onSelect={setActive}
		/>
	);

	return (
		<div className="-mx-4 -mt-4 -mb-10 flex h-[calc(100dvh-3.5rem)] min-h-[24rem] overflow-hidden border-t md:-mx-8 md:mt-0 md:mr-0">
			<aside
				aria-hidden={!historyOpen}
				className={cn(
					"hidden shrink-0 border-r bg-sidebar transition-[width] duration-200 motion-reduce:transition-none md:block",
					historyOpen ? "w-64" : "w-0 border-r-0",
				)}
				inert={!historyOpen}
			>
				<div className="h-full w-64">{history}</div>
			</aside>
			<Sheet onOpenChange={setSheetOpen} open={sheetOpen}>
				<SheetContent
					aria-describedby={undefined}
					className="w-72 gap-0 p-0"
					closeLabel={t("closeConversations")}
					side="left"
				>
					<SheetTitle className="p-4 pb-0">{t("conversations")}</SheetTitle>
					{history}
				</SheetContent>
			</Sheet>
			<section className="flex min-w-0 flex-1 flex-col">
				<header className="flex h-12 shrink-0 items-center gap-1 px-2">
					<Button
						aria-label={t("conversations")}
						className="md:hidden"
						onClick={() => setSheetOpen(true)}
						size="icon-sm"
						variant="ghost"
					>
						<PanelLeft className="size-4" />
					</Button>
					<Button
						aria-expanded={historyOpen}
						aria-label={historyOpen ? t("history.hide") : t("history.show")}
						className="hidden md:inline-flex"
						onClick={toggleHistory}
						size="icon-sm"
						variant="ghost"
					>
						<PanelLeft className="size-4" />
					</Button>
					<Button
						aria-label={t("newConversation")}
						onClick={newChat}
						size="icon-sm"
						variant="ghost"
					>
						<SquarePen className="size-4" />
					</Button>
					<p className="min-w-0 truncate px-2 font-medium text-sm">
						{activeTitle ?? (activeId ? "" : t("title"))}
					</p>
				</header>
				{loadingThread ? (
					<div
						aria-busy
						className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 px-4 py-6"
					>
						<span className="sr-only">{t("loadingMessages")}</span>
						<Skeleton className="ml-auto h-10 w-1/2 rounded-2xl" />
						<Skeleton className="h-24 w-3/4 rounded-2xl" />
						<Skeleton className="ml-auto h-10 w-1/3 rounded-2xl" />
					</div>
				) : (
					<ChatThread
						conversationId={activeId}
						initialMessages={initialMessages}
						key={activeId ?? "new"}
						onReplyFinished={refreshList}
						onStartConversation={startConversation}
						pending={isPendingThread ? pending?.message : null}
						settings={settings}
						starting={createConversation.isPending || !scopeReady}
					/>
				)}
			</section>
		</div>
	);
}
