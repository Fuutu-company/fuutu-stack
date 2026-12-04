"use client";

import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	Button,
	cn,
	Skeleton,
} from "@fuutu/ui";
import { MessagesSquare, SquarePen, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";

export type ChatConversation = {
	id: string;
	title: string;
	updatedAt: string | Date;
};

type Group = "today" | "yesterday" | "earlier";

function groupOf(updatedAt: string | Date, now: Date): Group {
	const day = new Date(updatedAt);
	const startOfToday = new Date(now);
	startOfToday.setHours(0, 0, 0, 0);
	if (day >= startOfToday) return "today";
	const startOfYesterday = new Date(startOfToday);
	startOfYesterday.setDate(startOfYesterday.getDate() - 1);
	return day >= startOfYesterday ? "yesterday" : "earlier";
}

type ChatHistoryProps = {
	conversations: ChatConversation[];
	activeId: string | null;
	loading: boolean;
	onSelect: (id: string) => void;
	onNew: () => void;
	onDelete: (id: string) => void;
	className?: string;
};

/** The conversation list: new chat, conversations by day, delete. */
export function ChatHistory({
	conversations,
	activeId,
	loading,
	onSelect,
	onNew,
	onDelete,
	className,
}: ChatHistoryProps) {
	const t = useTranslations("chat");
	const [deleteId, setDeleteId] = useState<string | null>(null);

	const groups = useMemo(() => {
		const now = new Date();
		const byGroup = new Map<Group, ChatConversation[]>();
		for (const conversation of conversations) {
			const group = groupOf(conversation.updatedAt, now);
			byGroup.set(group, [...(byGroup.get(group) ?? []), conversation]);
		}
		return (["today", "yesterday", "earlier"] as const)
			.map((group) => ({ group, items: byGroup.get(group) ?? [] }))
			.filter((g) => g.items.length > 0);
	}, [conversations]);

	return (
		<nav
			aria-label={t("history.title")}
			className={cn("flex h-full min-h-0 flex-col", className)}
		>
			<div className="p-3">
				<Button
					className="w-full justify-start"
					onClick={onNew}
					variant="outline"
				>
					<SquarePen className="size-4" />
					{t("newConversation")}
				</Button>
			</div>
			<div className="scrollbar-soft min-h-0 flex-1 overflow-y-auto px-2 pb-3">
				{loading ? (
					<div aria-busy className="space-y-2 px-1">
						<span className="sr-only">{t("loadingConversations")}</span>
						{["a", "b", "c", "d"].map((key) => (
							<Skeleton className="h-9 w-full" key={key} />
						))}
					</div>
				) : conversations.length === 0 ? (
					<div className="flex flex-col items-center gap-2 px-2 py-8 text-center">
						<MessagesSquare className="size-6 text-muted-foreground" />
						<p className="text-muted-foreground text-sm">
							{t("noConversations")}
						</p>
					</div>
				) : (
					groups.map(({ group, items }) => (
						<section className="mb-3" key={group}>
							<h2 className="px-3 pt-2 pb-1 font-medium text-muted-foreground text-xs">
								{t(`history.${group}`)}
							</h2>
							<ul className="space-y-0.5">
								{items.map((conversation) => {
									const active = conversation.id === activeId;
									return (
										<li
											className={cn(
												"group/item flex items-center rounded-full pr-1 text-sm transition-colors",
												active
													? "bg-accent text-accent-foreground"
													: "hover:bg-accent/60",
											)}
											key={conversation.id}
										>
											<button
												aria-current={active ? "page" : undefined}
												className="min-w-0 flex-1 truncate rounded-full px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
												onClick={() => onSelect(conversation.id)}
												type="button"
											>
												{conversation.title}
											</button>
											<Button
												aria-label={t("deleteConversationAria")}
												className="shrink-0 text-muted-foreground opacity-100 hover:text-destructive focus-visible:opacity-100 md:opacity-0 md:group-hover/item:opacity-100"
												onClick={() => setDeleteId(conversation.id)}
												size="icon-sm"
												variant="ghost"
											>
												<Trash2 className="size-3.5" />
											</Button>
										</li>
									);
								})}
							</ul>
						</section>
					))
				)}
			</div>
			<AlertDialog
				onOpenChange={(open) => {
					if (!open) setDeleteId(null);
				}}
				open={deleteId !== null}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("deleteConversation")}</AlertDialogTitle>
						<AlertDialogDescription>
							{t("deleteConfirmation")}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
						<AlertDialogAction
							onClick={() => {
								if (deleteId) onDelete(deleteId);
								setDeleteId(null);
							}}
						>
							{t("confirmDelete")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</nav>
	);
}
