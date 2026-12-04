"use client";

import {
	Badge,
	Button,
	Card,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@fuutu/ui";
import { Check, ChevronsUpDown, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import type { MockOrg } from "./mock-data";
import { OrgAvatar } from "./org-avatar";

/**
 * Concept Part C: the switcher is the "where am I?" anchor — a large mark,
 * the context name and, for an org, plan + own role. Zero orgs is an
 * explicit call to action instead of a bare "Organizations" link.
 */
export function ContextSwitcher({
	orgs,
	activeOrgId,
	userName,
	onSelect,
	onCreate,
}: {
	orgs: MockOrg[];
	/** null = personal context. */
	activeOrgId: string | null;
	userName: string;
	onSelect: (orgId: string | null) => void;
	onCreate: () => void;
}) {
	const t = useTranslations("orgConcept");
	const active = orgs.find((org) => org.id === activeOrgId) ?? null;

	return (
		<Card className="gap-3 p-3">
			<p className="px-1 font-semibold text-muted-foreground text-xs">
				{t("switcher.caption")}
			</p>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<button
						type="button"
						aria-label={t("switcher.switch")}
						className="flex w-full items-center gap-3 rounded-xl p-2 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
					>
						{active ? (
							<OrgAvatar name={active.name} logo={active.logo} size="md" />
						) : (
							<OrgAvatar name={userName} logo={null} size="md" personal />
						)}
						<span className="grid min-w-0 flex-1 leading-tight">
							<span className="truncate font-bold">
								{active ? active.name : t("switcher.personal")}
							</span>
							<span className="truncate text-muted-foreground text-xs">
								{active
									? t("switcher.you", { role: t(`roles.${active.role}`) })
									: t("switcher.personalSubtitle")}
							</span>
						</span>
						{active ? (
							<Badge variant="secondary">{t(`plans.${active.plan}`)}</Badge>
						) : null}
						<ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
					</button>
				</DropdownMenuTrigger>
				<DropdownMenuContent className="w-72" align="start">
					<DropdownMenuLabel className="text-muted-foreground text-xs">
						{t("switcher.personal")}
					</DropdownMenuLabel>
					<DropdownMenuItem onSelect={() => onSelect(null)} className="gap-2">
						<OrgAvatar name={userName} logo={null} size="sm" personal />
						<span className="flex-1 truncate">{t("switcher.personal")}</span>
						{activeOrgId === null ? <Check className="size-4" /> : null}
					</DropdownMenuItem>
					<DropdownMenuSeparator />
					<DropdownMenuLabel className="text-muted-foreground text-xs">
						{t("switcher.organizations")}
					</DropdownMenuLabel>
					{orgs.map((org) => (
						<DropdownMenuItem
							key={org.id}
							onSelect={() => onSelect(org.id)}
							className="gap-2"
						>
							<OrgAvatar name={org.name} logo={org.logo} size="sm" />
							<span className="flex-1 truncate">{org.name}</span>
							<Badge variant="secondary">{t(`plans.${org.plan}`)}</Badge>
							{activeOrgId === org.id ? <Check className="size-4" /> : null}
						</DropdownMenuItem>
					))}
					<DropdownMenuSeparator />
					<DropdownMenuItem onSelect={onCreate} className="gap-2">
						<Plus className="size-4" />
						{t("switcher.create")}
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			{orgs.length === 0 ? (
				<div className="space-y-2 rounded-xl bg-muted p-3">
					<p className="font-semibold text-sm">{t("switcher.createFirst")}</p>
					<p className="text-muted-foreground text-xs">
						{t("switcher.createFirstHint")}
					</p>
					<Button size="sm" className="w-full" onClick={onCreate}>
						<Plus className="size-4" />
						{t("switcher.create")}
					</Button>
				</div>
			) : null}
		</Card>
	);
}
