"use client";

import { createLogger } from "@fuutu/logs";
import {
	Button,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuShortcut,
	DropdownMenuTrigger,
	Skeleton,
} from "@fuutu/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Search, SquarePen } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import type { PromptInputMessage } from "@/components/ai-elements/prompt-input";
import { useFullOrganization } from "@/modules/app/organizations/use-full-organization";
import { client, orpc } from "@/utils/orpc";
import { toUIMessages } from "../lib/to-ui-messages";
import { ChatSearchDialog } from "./chat-search-dialog";
import { ChatThread } from "./chat-thread";
import type { ChatSettings } from "./chat-types";

const log = createLogger({ scope: "chat-layout" });

/** Messages loaded when a conversation opens (the API's page cap). */
const MESSAGE_PAGE = 100;

const fullOrgSchema = z.object({ id: z.string() });

type ChatLayoutProps = {
	slug?: string;
	settings: ChatSettings;
};

/**
 * The AI chat: full height inside the app shell, just the conversation —
 * a "+" menu starts a new chat or opens the chat search (a command
 * palette). The open conversation is in the URL (`?c=<id>`) so a reload
 * keeps it.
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
	const [searchOpen, setSearchOpen] = useState(false);
	const [pending, setPending] = useState<{
		id: string;
		message: PromptInputMessage;
	} | null>(null);

	// The first message of a new chat is sent once, by its thread. Leaving
	// that chat ends it — coming back loads the stored messages instead of
	// mounting a thread that would send the first message again.
	const previousActiveId = useRef(activeId);
	useEffect(() => {
		if (previousActiveId.current === activeId) return;
		if (pending && previousActiveId.current === pending.id) setPending(null);
		previousActiveId.current = activeId;
	}, [activeId, pending]);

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

	const onDeleted = useCallback(
		(id: string) => {
			queryClient.removeQueries({
				queryKey: orpc.chat.messages.list.key({
					input: { conversationId: id, limit: MESSAGE_PAGE },
				}),
			});
			if (activeId === id) setActive(null);
		},
		[queryClient, activeId, setActive],
	);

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

	// ⌘/Ctrl + Shift + O — new chat, ⌘/Ctrl + K — search chats (as in ChatGPT).
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (!(e.metaKey || e.ctrlKey)) return;
			const key = e.key.toLowerCase();
			if (e.shiftKey && key === "o") {
				e.preventDefault();
				newChat();
			} else if (!e.shiftKey && key === "k") {
				e.preventDefault();
				setSearchOpen((open) => !open);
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

	return (
		<div className="-mx-4 -mt-4 -mb-10 flex h-[calc(100dvh-3.5rem)] min-h-[24rem] flex-col overflow-hidden border-t md:-mx-8 md:mt-0">
			<header className="flex h-12 shrink-0 items-center gap-1 px-2 md:px-3">
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<Button aria-label={t("menu.label")} size="icon-sm" variant="ghost">
							<Plus className="size-4" />
						</Button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="start" className="w-56">
						<DropdownMenuItem onSelect={newChat}>
							<SquarePen className="size-4" />
							{t("menu.newChat")}
							<DropdownMenuShortcut>
								{t("menu.newChatShortcut")}
							</DropdownMenuShortcut>
						</DropdownMenuItem>
						<DropdownMenuItem onSelect={() => setSearchOpen(true)}>
							<Search className="size-4" />
							{t("menu.searchChats")}
							<DropdownMenuShortcut>
								{t("menu.searchShortcut")}
							</DropdownMenuShortcut>
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
				<h2 className="min-w-0 truncate px-1 font-medium text-sm">
					{activeTitle ?? (activeId ? "" : t("newConversation"))}
				</h2>
			</header>
			<ChatSearchDialog
				activeId={activeId}
				enabled={scopeReady}
				onDeleted={onDeleted}
				onNew={newChat}
				onOpenChange={setSearchOpen}
				onSelect={setActive}
				open={searchOpen}
				organizationId={organizationId}
			/>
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
		</div>
	);
}
