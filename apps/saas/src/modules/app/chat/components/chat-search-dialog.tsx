"use client";

import { createLogger } from "@fuutu/logs";
import {
	Button,
	cn,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
	Skeleton,
} from "@fuutu/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	MessageSquareIcon,
	PencilIcon,
	SquarePenIcon,
	Trash2Icon,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { type KeyboardEvent, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
	useCommandNavigation,
} from "@/components/ai-elements/command";
import { client, orpc } from "@/utils/orpc";
import { groupConversations } from "../lib/group-conversations";

const log = createLogger({ scope: "chat-search" });

/** Conversations the dialog shows (newest first, the API's page cap). */
const LIMIT = 100;
const SEARCH_DEBOUNCE_MS = 200;

type Conversation = { id: string; title: string; updatedAt: string | Date };

type ChatSearchDialogProps = {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** The org whose chats to list; null for the personal chat. */
	organizationId: string | null;
	/** False until an org route knows its org — nothing loads before. */
	enabled: boolean;
	activeId: string | null;
	onSelect: (id: string) => void;
	onNew: () => void;
	/** A conversation was deleted (the open one → start a new chat). */
	onDeleted: (id: string) => void;
};

function useDebounced<T>(value: T, ms: number): T {
	const [debounced, setDebounced] = useState(value);
	useEffect(() => {
		const timer = window.setTimeout(() => setDebounced(value), ms);
		return () => window.clearTimeout(timer);
	}, [value, ms]);
	return debounced;
}

/**
 * Search chats: a command palette over the conversations — search by
 * title, grouped by date, rename (F2) and delete (⌘/Ctrl + ⌫) inline,
 * fully keyboard navigable. The first option starts a new chat.
 */
export function ChatSearchDialog({
	open,
	onOpenChange,
	organizationId,
	enabled,
	activeId,
	onSelect,
	onNew,
	onDeleted,
}: ChatSearchDialogProps) {
	const t = useTranslations("chat.search");
	const format = useFormatter();
	const queryClient = useQueryClient();
	const [query, setQuery] = useState("");
	const [renaming, setRenaming] = useState<{
		id: string;
		title: string;
	} | null>(null);
	const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
	const search = useDebounced(query.trim(), SEARCH_DEBOUNCE_MS);

	const input = useMemo(
		() => ({
			...(organizationId ? { organizationId } : {}),
			limit: LIMIT,
			...(search ? { query: search } : {}),
		}),
		[organizationId, search],
	);
	const conversationsQuery = useQuery({
		...orpc.chat.conversations.list.queryOptions({ input }),
		enabled: enabled && open,
		placeholderData: (previous) => previous,
	});
	const conversations: Conversation[] = conversationsQuery.data?.items ?? [];
	// One "now" per opening: groups and relative times agree with each other.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `open` is the trigger
	const now = useMemo(() => new Date(), [open]);
	const groups = useMemo(
		() => groupConversations(conversations, now),
		[conversations, now],
	);
	/**
	 * A chat's last change, relative to `now`. The server's clock may run
	 * ahead of the browser's (a reply just finished): a time in the future
	 * is "just now", never "in 2 seconds".
	 */
	const relativeUpdated = (updatedAt: string | Date) => {
		const updated = new Date(updatedAt);
		return updated.getTime() >= now.getTime()
			? t("justNow")
			: format.relativeTime(updated, now);
	};
	/** Options in order: "New chat", then the conversations by group. */
	const options = useMemo(
		() => [null, ...groups.flatMap((g) => g.items)] as (Conversation | null)[],
		[groups],
	);

	const refresh = () =>
		queryClient.invalidateQueries({
			queryKey: orpc.chat.conversations.list.key(),
		});

	const rename = useMutation({
		mutationFn: (vars: { id: string; title: string }) =>
			client.chat.conversations.rename({
				conversationId: vars.id,
				title: vars.title,
			}),
		onSuccess: (renamed) => {
			setRenaming(null);
			// Every cached list (the header's title too) shows the new title at
			// once — not only after its refetch.
			queryClient.setQueriesData<{ items: Conversation[] }>(
				{ queryKey: orpc.chat.conversations.list.key() },
				(old) =>
					old && {
						...old,
						items: old.items.map((c) =>
							c.id === renamed.id ? { ...c, title: renamed.title } : c,
						),
					},
			);
			void refresh();
		},
		onError: (error) => {
			log.error("rename conversation failed", { error });
			toast.error(t("renameError"));
		},
	});

	const remove = useMutation({
		mutationFn: (id: string) =>
			client.chat.conversations.delete({ conversationId: id }),
		onSuccess: (_data, id) => {
			setConfirmDelete(null);
			void refresh();
			onDeleted(id);
			toast.success(t("deleted"));
		},
		onError: (error) => {
			log.error("delete conversation failed", { error });
			toast.error(t("deleteError"));
		},
	});

	const pick = (index: number) => {
		const option = options[index];
		if (option === undefined) return;
		onOpenChange(false);
		if (option === null) onNew();
		else onSelect(option.id);
	};
	const nav = useCommandNavigation(options.length, pick);
	const activeOption = options[nav.activeIndex];

	useEffect(() => {
		if (!open) {
			setQuery("");
			setRenaming(null);
			setConfirmDelete(null);
		}
	}, [open]);

	const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (!activeOption) return;
		if (event.key === "F2") {
			event.preventDefault();
			setRenaming({ id: activeOption.id, title: activeOption.title });
		} else if (event.key === "Backspace" && (event.metaKey || event.ctrlKey)) {
			event.preventDefault();
			setConfirmDelete(activeOption.id);
		}
	};

	const saveRename = () => {
		const title = renaming?.title.trim();
		if (!renaming || !title) return;
		rename.mutate({ id: renaming.id, title });
	};

	let index = 0;
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent
				className="data-[state=closed]:slide-out-to-top-[2%] data-[state=open]:slide-in-from-top-[2%] top-[12dvh] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl"
				closeLabel={t("close")}
			>
				<DialogTitle className="sr-only">{t("title")}</DialogTitle>
				<DialogDescription className="sr-only">
					{t("description")}
				</DialogDescription>
				<CommandInput
					aria-label={t("placeholder")}
					nav={nav}
					onChange={(e) => {
						setQuery(e.currentTarget.value);
						nav.setActiveIndex(0);
					}}
					onKeyDown={onInputKeyDown}
					placeholder={t("placeholder")}
					value={query}
				/>
				<CommandList label={t("results")} nav={nav}>
					<CommandItem index={0} nav={nav} onPick={() => pick(0)}>
						<SquarePenIcon className="size-4 shrink-0" />
						<span className="flex-1 font-medium">{t("newChat")}</span>
						<kbd className="hidden font-sans text-muted-foreground text-xs sm:inline">
							{t("newChatShortcut")}
						</kbd>
					</CommandItem>
					{conversationsQuery.isPending && enabled ? (
						<div aria-busy className="space-y-2 p-2">
							<span className="sr-only">{t("loading")}</span>
							{["a", "b", "c"].map((key) => (
								<Skeleton className="h-9 w-full rounded-xl" key={key} />
							))}
						</div>
					) : conversations.length === 0 ? (
						<CommandEmpty>{search ? t("noResults") : t("empty")}</CommandEmpty>
					) : (
						groups.map(({ group, items }) => (
							<CommandGroup heading={t(`groups.${group}`)} key={group}>
								{items.map((conversation) => {
									index += 1;
									const i = index;
									if (renaming?.id === conversation.id) {
										return (
											<form
												className="flex items-center gap-2 px-2 py-1"
												key={conversation.id}
												onSubmit={(e) => {
													e.preventDefault();
													saveRename();
												}}
											>
												<input
													aria-label={t("renameLabel")}
													autoFocus
													className="h-9 min-w-0 flex-1 rounded-xl border bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
													maxLength={80}
													onChange={(e) =>
														setRenaming({
															id: conversation.id,
															title: e.currentTarget.value,
														})
													}
													onKeyDown={(e) => {
														if (e.key === "Escape") {
															e.preventDefault();
															e.stopPropagation();
															setRenaming(null);
														}
													}}
													value={renaming.title}
												/>
												<Button
													disabled={!renaming.title.trim() || rename.isPending}
													size="sm"
													type="submit"
												>
													{t("save")}
												</Button>
											</form>
										);
									}
									if (confirmDelete === conversation.id) {
										return (
											<div
												className="flex items-center gap-2 rounded-xl bg-destructive/10 px-3 py-1.5 text-sm"
												key={conversation.id}
												role="alert"
											>
												<span className="min-w-0 flex-1 truncate">
													{t("confirmDelete", { title: conversation.title })}
												</span>
												<Button
													onClick={() => setConfirmDelete(null)}
													onKeyDown={(e) => {
														if (e.key === "Escape") {
															e.stopPropagation();
															setConfirmDelete(null);
														}
													}}
													size="sm"
													variant="ghost"
												>
													{t("cancel")}
												</Button>
												<Button
													autoFocus
													disabled={remove.isPending}
													onClick={() => remove.mutate(conversation.id)}
													onKeyDown={(e) => {
														if (e.key === "Escape") {
															e.stopPropagation();
															setConfirmDelete(null);
														}
													}}
													size="sm"
													variant="destructive"
												>
													{t("delete")}
												</Button>
											</div>
										);
									}
									return (
										<CommandItem
											aria-current={
												conversation.id === activeId ? "page" : undefined
											}
											index={i}
											key={conversation.id}
											nav={nav}
											onPick={() => pick(i)}
										>
											<MessageSquareIcon className="size-4 shrink-0 text-muted-foreground" />
											<span className="min-w-0 flex-1 truncate">
												{conversation.title}
											</span>
											<span className="shrink-0 text-muted-foreground text-xs group-data-[active]/item:hidden max-sm:hidden">
												{relativeUpdated(conversation.updatedAt)}
											</span>
											<span
												className={cn(
													"hidden shrink-0 items-center gap-0.5 group-data-[active]/item:flex max-sm:flex",
												)}
											>
												<Button
													aria-label={t("rename", {
														title: conversation.title,
													})}
													className="size-7"
													onClick={(e) => {
														e.stopPropagation();
														setRenaming({
															id: conversation.id,
															title: conversation.title,
														});
													}}
													size="icon-xs"
													tabIndex={-1}
													variant="ghost"
												>
													<PencilIcon />
												</Button>
												<Button
													aria-label={t("deleteLabel", {
														title: conversation.title,
													})}
													className="size-7 hover:text-destructive"
													onClick={(e) => {
														e.stopPropagation();
														setConfirmDelete(conversation.id);
													}}
													size="icon-xs"
													tabIndex={-1}
													variant="ghost"
												>
													<Trash2Icon />
												</Button>
											</span>
										</CommandItem>
									);
								})}
							</CommandGroup>
						))
					)}
				</CommandList>
				<div className="hidden items-center gap-4 border-t px-4 py-2.5 text-muted-foreground text-xs sm:flex">
					<span>{t("hints.navigate")}</span>
					<span>{t("hints.open")}</span>
					<span>{t("hints.rename")}</span>
					<span>{t("hints.delete")}</span>
				</div>
			</DialogContent>
		</Dialog>
	);
}
