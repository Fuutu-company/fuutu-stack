"use client";

import {
	Card,
	Label,
	Switch,
	Tabs,
	TabsContent,
	TabsList,
	TabsTrigger,
} from "@fuutu/ui";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { ContextSwitcher } from "./context-switcher";
import { CreateOrgDialog, type CreateOrgInput } from "./create-org-dialog";
import { MOCK_ORGS, MOCK_USER, type MockOrg } from "./mock-data";
import { type OrgDirection, OrgHome } from "./org-home";
import { PersonalHome } from "./personal-home";

/**
 * Click prototype for docs/plans/…-org-flows-dashboards.md (Part D).
 * Self-contained: mock state only, no API, no routing — the switcher,
 * the create dialog and both homes share one local state so the target
 * flow "create → land in the new org, active, switcher updated" can be
 * clicked through.
 */
export function OrgConceptPrototype() {
	const t = useTranslations("orgConcept");
	const ids = { zero: useId(), limit: useId() };
	const [orgs, setOrgs] = useState<MockOrg[]>(MOCK_ORGS);
	const [activeOrgId, setActiveOrgId] = useState<string | null>(null);
	const [direction, setDirection] = useState<OrgDirection>("calm");
	const [zeroOrgs, setZeroOrgs] = useState(false);
	const [atLimit, setAtLimit] = useState(false);
	const [creating, setCreating] = useState(false);

	const visibleOrgs = zeroOrgs ? [] : orgs;
	const active = visibleOrgs.find((org) => org.id === activeOrgId) ?? null;
	const orgLimit = MOCK_USER.orgLimit;
	const used = atLimit ? orgLimit : visibleOrgs.length;

	function create(input: CreateOrgInput) {
		const org: MockOrg = {
			id: `org_${input.slug}_${Date.now()}`,
			name: input.name,
			slug: input.slug,
			logo: input.logo,
			plan: "free",
			role: "owner",
			members: 1,
			seats: 5,
			creditsUsed: 0,
			creditsTotal: 10_000,
			apiKeys: 0,
			renewsAt: null,
		};
		setOrgs((list) => [...(zeroOrgs ? [] : list), org]);
		setZeroOrgs(false);
		// Target behaviour: the new org is active and open right away.
		setActiveOrgId(org.id);
		setCreating(false);
	}

	return (
		<div className="space-y-6">
			<Card
				className="flex-row flex-wrap items-center gap-x-6 gap-y-3 p-4"
				aria-label={t("controls.label")}
			>
				<div className="flex items-center gap-2">
					<span className="font-semibold text-sm">
						{t("controls.direction")}
					</span>
					<Tabs
						value={direction}
						onValueChange={(value) => setDirection(value as OrgDirection)}
					>
						<TabsList>
							<TabsTrigger value="calm">
								{t("controls.directionCalm")}
							</TabsTrigger>
							<TabsTrigger value="accent">
								{t("controls.directionAccent")}
							</TabsTrigger>
						</TabsList>
					</Tabs>
				</div>
				<div className="flex items-center gap-2">
					<Switch
						id={ids.zero}
						checked={zeroOrgs}
						onCheckedChange={(checked) => {
							setZeroOrgs(checked);
							if (checked) setActiveOrgId(null);
						}}
					/>
					<Label htmlFor={ids.zero}>{t("controls.zeroOrgs")}</Label>
				</div>
				<div className="flex items-center gap-2">
					<Switch
						id={ids.limit}
						checked={atLimit}
						onCheckedChange={setAtLimit}
					/>
					<Label htmlFor={ids.limit}>{t("controls.atLimit")}</Label>
				</div>
			</Card>

			<div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
				<div className="space-y-4">
					<ContextSwitcher
						orgs={visibleOrgs}
						activeOrgId={active?.id ?? null}
						userName={MOCK_USER.firstName}
						onSelect={setActiveOrgId}
						onCreate={() => setCreating(true)}
					/>
				</div>

				<Tabs
					value={active ? "organization" : "personal"}
					onValueChange={(value) =>
						setActiveOrgId(
							value === "organization" ? (visibleOrgs[0]?.id ?? null) : null,
						)
					}
					className="min-w-0 gap-4"
				>
					<TabsList aria-label={t("controls.view")}>
						<TabsTrigger value="personal">{t("controls.personal")}</TabsTrigger>
						<TabsTrigger value="organization" disabled={!visibleOrgs.length}>
							{t("controls.organization")}
						</TabsTrigger>
					</TabsList>
					<TabsContent value="personal">
						<PersonalHome
							orgs={visibleOrgs}
							orgLimit={orgLimit}
							userPlan={MOCK_USER.plan}
							onOpenOrg={setActiveOrgId}
							onCreate={() => setCreating(true)}
						/>
					</TabsContent>
					<TabsContent value="organization">
						{active ? <OrgHome org={active} direction={direction} /> : null}
					</TabsContent>
				</Tabs>
			</div>

			<CreateOrgDialog
				open={creating}
				onOpenChange={setCreating}
				used={used}
				max={orgLimit}
				plan={MOCK_USER.plan}
				onCreate={create}
			/>
		</div>
	);
}
