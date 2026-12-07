"use client";

import { createLogger } from "@fuutu/logs";
import {
	hasOrgPermission,
	ORG_POLICY,
	OrgAccessControl,
	PERMISSIONS,
	toOrgRole,
} from "@fuutu/rbac";
import {
	Alert,
	AlertDescription,
	AlertTitle,
	Button,
	Skeleton,
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@fuutu/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCw, Search, SquarePen } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";
import { z } from "zod";
import type { PromptInputMessage } from "@/components/ai-elements/prompt-input";
import { isNotFound } from "@/lib/api-error";
import { useFullOrganization } from "@/modules/app/organizations/use-full-organization";
import { useOrgRole } from "@/modules/app/organizations/use-org-role";
import { client, orpc } from "@/utils/orpc";
import { toUIMessages } from "../lib/to-ui-messages";
import { ChatSearchDialog } from "./chat-search-dialog";
import { ChatThread } from "./chat-thread";
import type { ChatSettings } from "./chat-types";

const log = createLogger({ scope: "chat-layout" });

/** The API's page cap. */
const MESSAGE_PAGE = 100;

const fullOrgSchema = z.object({ id: z.string() });

const orgAccess = new OrgAccessControl(ORG_POLICY);

type ChatLayoutProps = {
	slug?: string;
	settings: ChatSettings;
};

/** The open conversation lives in the URL (`?c=<id>`) so a reload keeps it. */
export function ChatLayout({ slug, settings }: ChatLayoutProps) {
	const t = useTranslations("chat");
	const queryClient = useQueryClient();
	const pathname = usePathname();
	const searchParams = useSearchParams();

	// The org in the URL, never the session's active org: a stale one would turn
	// the personal chat into an org chat.
	const parsedOrg = fullOrgSchema.safeParse(useFullOrganization(slug).data);
	const organizationId = slug && parsedOrg.success ? parsedOrg.data.id : null;
	// Nothing loads until the org resolved, else requests run in the personal scope.
	const scopeReady = !slug || organizationId !== null;
	const role = useOrgRole(slug ?? null);
	const canTopUp =
		!slug ||
		(role !== undefined &&
			hasOrgPermission(orgAccess, toOrgRole(role), PERMISSIONS.PAYMENT.CREATE));

	const activeId = searchParams.get("c");
	const [searchOpen, setSearchOpen] = useState(false);
	const [pending, setPending] = useState<{
		id: string;
		message: PromptInputMessage;
	} | null>(null);

	// Leaving a new chat ends its one-time first send; coming back loads stored messages.
	const previousActiveId = useRef(activeId);
	useEffect(() => {
		if (previousActiveId.current === activeId) return;
		if (pending && previousActiveId.current === pending.id) setPending(null);
		previousActiveId.current = activeId;
	}, [activeId, pending]);

	// History API, not the router: avoids a server re-render.
	const setActive = useCallback(
		(id: string | null, mode: "push" | "replace" = "push") => {
			const params = new URLSearchParams(searchParams.toString());
			if (id) params.set("c", id);
			else params.delete("c");
			const query = params.toString();
			const url = query ? `${pathname}?${query}` : pathname;
			if (mode === "replace") window.history.replaceState(null, "", url);
			else window.history.pushState(null, "", url);
		},
		[pathname, searchParams],
	);

	const listKey = orpc.chat.conversations.list.key();

	const messagesQuery = useQuery({
		...orpc.chat.messages.list.queryOptions({
			input: { conversationId: activeId ?? "", limit: MESSAGE_PAGE },
		}),
		enabled: scopeReady && Boolean(activeId) && pending?.id !== activeId,
		// One retry, then the chat's own error state; a missing chat is just a new chat.
		retry: (failures, error) => !isNotFound(error) && failures < 1,
		meta: { silent: true },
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
			// Leave first, else the thread query would reload the deleted chat.
			if (activeId === id) setActive(null);
			queryClient.removeQueries({
				queryKey: orpc.chat.messages.list.key({
					input: { conversationId: id, limit: MESSAGE_PAGE },
				}),
			});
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

	const isPendingThread = pending !== null && pending.id === activeId;
	// A `?c=` id that does not exist is a new chat; the stale id leaves the URL.
	const threadGone =
		Boolean(activeId) && !isPendingThread && isNotFound(messagesQuery.error);
	useEffect(() => {
		if (threadGone) setActive(null, "replace");
	}, [threadGone, setActive]);
	const loadingThread =
		Boolean(activeId) && !isPendingThread && messagesQuery.isPending;
	// Never an empty thread that would look like a new chat.
	const threadFailed =
		Boolean(activeId) &&
		!isPendingThread &&
		messagesQuery.isError &&
		!threadGone;
	const initialMessages = useMemo(
		() =>
			isPendingThread || threadGone
				? []
				: toUIMessages(messagesQuery.data?.items ?? []),
		[isPendingThread, threadGone, messagesQuery.data],
	);
	const threadId = threadGone ? null : activeId;

	return (
		<div className="-mx-4 -mt-4 -mb-10 flex h-[calc(100dvh-3.5rem)] min-h-[24rem] flex-col overflow-hidden border-t md:-mx-8 md:mt-0">
			<TooltipProvider>
				<header className="flex h-12 shrink-0 items-center gap-1 px-2 md:px-3">
					<HeaderButton
						label={t("menu.searchChats")}
						onClick={() => setSearchOpen(true)}
						shortcut={t("menu.searchShortcut")}
					>
						<Search className="size-4" />
					</HeaderButton>
					<HeaderButton
						label={t("menu.newChat")}
						onClick={newChat}
						shortcut={t("menu.newChatShortcut")}
					>
						<SquarePen className="size-4" />
					</HeaderButton>
				</header>
			</TooltipProvider>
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
			{threadFailed ? (
				<div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 py-6">
					<Alert role="alert">
						<AlertTitle>{t("loadError.title")}</AlertTitle>
						<AlertDescription className="flex flex-col items-start gap-3">
							{t("loadError.description")}
							<Button
								disabled={messagesQuery.isFetching}
								onClick={() => void messagesQuery.refetch()}
								size="sm"
								variant="outline"
							>
								<RotateCw className="size-3.5" />
								{t("loadError.retry")}
							</Button>
						</AlertDescription>
					</Alert>
				</div>
			) : loadingThread ? (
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
					conversationId={threadId}
					initialMessages={initialMessages}
					key={threadId ?? "new"}
					onReplyFinished={refreshList}
					onStartConversation={startConversation}
					pending={isPendingThread ? pending?.message : null}
					settings={settings}
					canTopUp={canTopUp}
					starting={createConversation.isPending || !scopeReady}
				/>
			)}
		</div>
	);
}

function HeaderButton({
	label,
	shortcut,
	onClick,
	children,
}: {
	label: string;
	shortcut: string;
	onClick: () => void;
	children: ReactNode;
}) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					aria-label={label}
					onClick={onClick}
					size="icon-sm"
					variant="ghost"
				>
					{children}
				</Button>
			</TooltipTrigger>
			<TooltipContent className="flex items-center gap-2" side="bottom">
				{label}
				<kbd className="font-sans opacity-70">{shortcut}</kbd>
			</TooltipContent>
		</Tooltip>
	);
}
