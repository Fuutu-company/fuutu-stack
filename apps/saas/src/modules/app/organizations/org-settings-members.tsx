"use client";

import { authClient } from "@fuutu/auth/client";
import { createLogger } from "@fuutu/logs";
import {
	assignableOrgRoles,
	canChangeMemberRole,
	hasOrgPermission,
	ORG_POLICY,
	ORG_ROLE_HIERARCHY,
	OrgAccessControl,
	type OrgRole,
	PERMISSIONS,
	toOrgRole,
} from "@fuutu/rbac";
import {
	Button,
	type ButtonStatus,
	Card,
	CardContent,
	Input,
	PageHeader,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
	usePresence,
} from "@fuutu/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Mail, Sparkles, UserMinus } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
	planGateMessage,
	type SeatLimit,
	seatLimitFromError,
} from "@/lib/api-error";
import { optimisticUpdate } from "@/lib/optimistic";
import { orpc } from "@/utils/orpc";
import { MembersSkeleton } from "./members-skeleton";
import {
	fullOrganizationQueryKey,
	useFullOrganization,
	useInvalidateOrganization,
} from "./use-full-organization";

const log = createLogger({ scope: "org-members" });

const ac = new OrgAccessControl(ORG_POLICY);

type Member = {
	id: string;
	userId: string;
	role: string;
	user?: { name?: string | null; email?: string };
};

type Invitation = {
	id: string;
	email: string;
	role: string;
	status: string;
	/** Shown before the server confirmed it (optimistic row). */
	optimistic?: boolean;
};

type InviteVars = { email: string; role: "member" | "admin" };

/** How long the invite button shows its check before it is ready again. */
const SUCCESS_MS = 1200;

const invitationKey = (i: Invitation) => i.email.toLowerCase();
const memberKey = (m: Member) => m.id;

type FullOrg = {
	id: string;
	name: string;
	slug: string;
	members?: Member[];
	invitations?: Invitation[];
};

export function OrgSettingsMembers({ slug }: { slug: string }) {
	const t = useTranslations();
	const { data: session } = authClient.useSession();
	const orgQuery = useFullOrganization(slug);
	// Better Auth's getFullOrganization() returns a superset of FullOrg — narrowing is safe.
	const org = (orgQuery.data ?? null) as FullOrg | null;
	const loading = orgQuery.isPending;
	const invalidateOrganization = useInvalidateOrganization();
	const load = () => invalidateOrganization(slug);
	const [inviteEmail, setInviteEmail] = useState("");
	const [inviteRole, setInviteRole] = useState<"member" | "admin">("member");
	const queryClient = useQueryClient();
	const orgKey = fullOrganizationQueryKey(slug);
	const [inviteStatus, setInviteStatus] = useState<ButtonStatus>("idle");
	// Set from the server's PAYMENT_REQUIRED answer — seats are never
	// pre-counted here; the auth seat hook is the single source of truth.
	const [seatLimit, setSeatLimit] = useState<SeatLimit | null>(null);
	const [busy, setBusy] = useState<string | null>(null);

	const currentUserId = session?.user?.id;
	const currentUserRole = org?.members?.find(
		(m) => m.userId === currentUserId,
	)?.role;
	const canManageMembers = currentUserRole
		? hasOrgPermission(
				ac,
				toOrgRole(currentUserRole),
				PERMISSIONS.INVITE_MEMBER,
			)
		: false;
	const actorRole = toOrgRole(currentUserRole);
	// Same permission the updateRole procedure checks server-side.
	const canChangeRoles = currentUserRole
		? hasOrgPermission(ac, actorRole, PERMISSIONS.ORGANIZATION.UPDATE)
		: false;
	// The API returns members in storage order, which is not stable — sort so
	// the list never reshuffles between loads: highest role first, then email.
	const members = org?.members
		? [...org.members].sort(
				(a, b) =>
					ORG_ROLE_HIERARCHY.indexOf(toOrgRole(b.role)) -
						ORG_ROLE_HIERARCHY.indexOf(toOrgRole(a.role)) ||
					(a.user?.email ?? a.userId).localeCompare(b.user?.email ?? b.userId),
			)
		: undefined;
	const pendingInvitations =
		org?.invitations?.filter((i) => i.status === "pending") ?? [];
	const memberRows = usePresence(members ?? [], memberKey);
	const invitationRows = usePresence(pendingInvitations, invitationKey);
	const ownerCount =
		org?.members?.filter((m) => toOrgRole(m.role) === "owner").length ?? 0;

	function roleOptionsFor(m: Member): OrgRole[] {
		const current = toOrgRole(m.role);
		if (!canChangeRoles || m.userId === currentUserId) return [];
		// The last owner keeps the role — an org always needs one.
		if (current === "owner" && ownerCount <= 1) return [];
		const options = assignableOrgRoles(actorRole).filter((role) =>
			canChangeMemberRole(actorRole, current, role),
		);
		return options.some((role) => role !== current) ? options : [];
	}

	const roleLabel: Record<string, string> = {
		owner: t("organizations.settings.roleOwner"),
		admin: t("organizations.settings.roleAdmin"),
		member: t("organizations.settings.roleMember"),
	};

	useEffect(() => {
		if (inviteStatus !== "success") return;
		const timer = setTimeout(() => setInviteStatus("idle"), SUCCESS_MS);
		return () => clearTimeout(timer);
	}, [inviteStatus]);

	// Optimistic: the invitation row slides in on submit; the server's
	// answer only confirms it (or rolls it back with a toast).
	const inviteHandlers = optimisticUpdate<FullOrg, InviteVars>(queryClient, {
		queryKey: orgKey,
		update: (current, { email, role }) =>
			// Already pending: the server will refuse it — show no second row.
			current.invitations?.some(
				(i) =>
					i.status === "pending" &&
					i.email.toLowerCase() === email.toLowerCase(),
			)
				? current
				: {
						...current,
						invitations: [
							...(current.invitations ?? []),
							{
								id: `optimistic:${email}`,
								email,
								role,
								status: "pending",
								optimistic: true,
							},
						],
					},
		onRollback: (e, { email }) => {
			setInviteEmail((typed) => typed || email);
			const limit = seatLimitFromError(e);
			if (limit) {
				setSeatLimit(limit);
				return;
			}
			// One message: what was undone, and why.
			toast.error(t("organizations.settings.inviteRolledBack", { email }), {
				description: planGateMessage(e, t, "organizations.settings.failed"),
			});
		},
	});
	const inviteMutation = useMutation({
		mutationFn: ({ email, role }: InviteVars) =>
			orpc.organizations.members.invite.call({
				organizationId: org?.id ?? "",
				email,
				role,
			}),
		...inviteHandlers,
		onSuccess: () => setInviteStatus("success"),
		onError: (e, vars, context) => {
			log.error("inviteMember failed", { err: e });
			setInviteStatus("idle");
			inviteHandlers.onError(e, vars, context);
		},
		onSettled: () => load(),
	});

	function invite(e: React.FormEvent) {
		e.preventDefault();
		if (!org || inviteStatus === "pending") return;
		setInviteStatus("pending");
		setSeatLimit(null);
		const vars = { email: inviteEmail.trim(), role: inviteRole };
		setInviteEmail("");
		inviteMutation.mutate(vars);
	}

	const removeHandlers = optimisticUpdate<FullOrg, Member>(queryClient, {
		queryKey: orgKey,
		update: (current, member) => ({
			...current,
			members: current.members?.filter((m) => m.id !== member.id),
		}),
		onRollback: (e, member) => {
			toast.error(
				t("organizations.settings.removeRolledBack", {
					name: member.user?.name ?? member.user?.email ?? member.userId,
				}),
				{ description: planGateMessage(e, t, "organizations.settings.failed") },
			);
		},
	});
	const removeMutation = useMutation({
		mutationFn: (member: Member) =>
			orpc.organizations.members.remove.call({
				organizationId: org?.id ?? "",
				memberIdOrEmail: member.id,
			}),
		...removeHandlers,
		onError: (e, member, context) => {
			log.error("removeMember failed", { err: e });
			removeHandlers.onError(e, member, context);
		},
		onSuccess: () => setSeatLimit(null),
		onSettled: () => load(),
	});

	function removeMember(member: Member) {
		if (!org) return;
		removeMutation.mutate(member);
	}

	const cancelHandlers = optimisticUpdate<FullOrg, Invitation>(queryClient, {
		queryKey: orgKey,
		update: (current, invitation) => ({
			...current,
			invitations: current.invitations?.filter((i) => i.id !== invitation.id),
		}),
		onRollback: (e, invitation) => {
			toast.error(
				t("organizations.settings.cancelRolledBack", {
					email: invitation.email,
				}),
				{ description: planGateMessage(e, t, "organizations.settings.failed") },
			);
		},
	});
	const cancelMutation = useMutation({
		mutationFn: (invitation: Invitation) =>
			orpc.organizations.invitations.revoke.call({
				invitationId: invitation.id,
			}),
		...cancelHandlers,
		onError: (e, invitation, context) => {
			log.error("cancelInvite failed", { err: e });
			cancelHandlers.onError(e, invitation, context);
		},
		onSuccess: () => setSeatLimit(null),
		onSettled: () => load(),
	});

	function cancelInvite(invitation: Invitation) {
		if (invitation.optimistic) return;
		cancelMutation.mutate(invitation);
	}

	async function changeRole(m: Member, role: OrgRole) {
		if (!org || toOrgRole(m.role) === role) return;
		setBusy(m.id);
		try {
			await orpc.organizations.members.updateRole.call({
				organizationId: org.id,
				memberId: m.id,
				role,
			});
			toast.success(t("organizations.settings.roleUpdated"));
			await load();
		} catch (e) {
			log.error("updateMemberRole failed", { err: e });
			toast.error(
				planGateMessage(e, t, "organizations.settings.roleUpdateFailed"),
			);
		} finally {
			setBusy(null);
		}
	}

	if (loading) {
		return <MembersSkeleton />;
	}
	if (!org) {
		return <p className="text-muted-foreground text-sm">{t("common.error")}</p>;
	}

	return (
		<div className="motion-reveal space-y-6">
			<PageHeader
				variant="compact"
				title={t("organizations.settings.members")}
			/>

			<Card className="py-0">
				<CardContent className="space-y-6 p-6 md:p-8">
					{canManageMembers && seatLimit && (
						<div className="flex flex-col gap-3 rounded-xl bg-area-users p-4 text-area-users-foreground sm:flex-row sm:items-center sm:justify-between">
							<div className="min-w-0">
								<p className="font-bold text-sm">
									{t("organizations.settings.seatLimitReached", {
										seats: seatLimit.seatsTotal,
									})}
								</p>
								<p className="font-medium text-xs">
									{t("organizations.settings.seatLimitHint")}
								</p>
							</div>
							<Button asChild size="sm">
								<Link href={seatLimit.upgradeUrl}>
									<Sparkles className="size-4" />
									{t("organizations.settings.seatLimitCta")}
								</Link>
							</Button>
						</div>
					)}
					{canManageMembers && (
						<form onSubmit={invite} className="flex flex-col gap-3 sm:flex-row">
							<Input
								type="email"
								placeholder={t("organizations.settings.invitePlaceholder")}
								value={inviteEmail}
								onChange={(e) => setInviteEmail(e.target.value)}
								required
								className="flex-1"
							/>
							<Select
								value={inviteRole}
								onValueChange={(v) => setInviteRole(v as "member" | "admin")}
							>
								<SelectTrigger
									aria-label={t("organizations.settings.roleSelectLabel")}
									className="sm:w-32"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="member">
										{t("organizations.settings.roleMember")}
									</SelectItem>
									<SelectItem value="admin">
										{t("organizations.settings.roleAdmin")}
									</SelectItem>
								</SelectContent>
							</Select>
							<Button
								type="submit"
								status={inviteStatus}
								disabled={inviteStatus === "idle" && !inviteEmail}
								data-testid="invite-submit"
							>
								<Mail className="size-4" />
								{t("organizations.settings.sendInvite")}
							</Button>
						</form>
					)}

					{memberRows.length > 0 && (
						<div>
							<p className="mb-2 font-medium text-sm">
								{t("organizations.settings.activeMembers")}
							</p>
							<ul className="divide-y overflow-hidden rounded-xl border">
								{memberRows.map(({ key, item: m, state }) => {
									const roleOptions = roleOptionsFor(m);
									const memberName = m.user?.name ?? m.user?.email ?? m.userId;
									return (
										<li key={key} data-presence={state} className="motion-row">
											<div className="flex min-h-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 overflow-hidden p-3">
												<div className="min-w-0 flex-1 basis-48">
													<p className="truncate font-medium text-sm">
														{memberName}
													</p>
													<p className="break-all text-muted-foreground text-xs">
														{m.user?.email} ·{" "}
														{roleLabel[toOrgRole(m.role)] ?? m.role}
													</p>
												</div>
												<div className="flex shrink-0 items-center gap-2">
													{roleOptions.length > 0 && (
														<Select
															value={toOrgRole(m.role)}
															onValueChange={(v) => changeRole(m, toOrgRole(v))}
															disabled={busy === m.id}
														>
															<SelectTrigger
																aria-label={t(
																	"organizations.settings.changeRoleLabel",
																	{ name: memberName },
																)}
																className="w-auto min-w-28"
															>
																<SelectValue />
															</SelectTrigger>
															<SelectContent>
																{roleOptions.map((role) => (
																	<SelectItem key={role} value={role}>
																		{roleLabel[role]}
																	</SelectItem>
																))}
															</SelectContent>
														</Select>
													)}
													{canManageMembers &&
														toOrgRole(m.role) !== "owner" && (
															<Button
																variant="ghost"
																size="sm"
																onClick={() => removeMember(m)}
																disabled={state === "exiting"}
															>
																<UserMinus className="size-4" />
																<span className="sr-only">
																	{t("organizations.settings.removeMember")}
																</span>
															</Button>
														)}
												</div>
											</div>
										</li>
									);
								})}
							</ul>
						</div>
					)}

					{invitationRows.length > 0 && (
						<div className="motion-reveal">
							<p className="mb-2 font-medium text-sm">
								{t("organizations.settings.pendingInvitations")}
							</p>
							<ul
								className="divide-y overflow-hidden rounded-xl border"
								data-testid="pending-invitations"
							>
								{invitationRows.map(({ key, item: i, state }) => (
									<li
										key={key}
										data-presence={state}
										data-optimistic={i.optimistic ? "" : undefined}
										className="motion-row"
									>
										<div className="flex min-h-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 overflow-hidden p-3">
											<div className="min-w-0 flex-1 basis-48">
												<p className="break-all font-medium text-sm">
													{i.email}
												</p>
												<p className="text-muted-foreground text-xs">
													{i.optimistic
														? t("organizations.settings.invitePending")
														: (roleLabel[toOrgRole(i.role)] ?? i.role)}
												</p>
											</div>
											{canManageMembers && (
												<Button
													variant="ghost"
													size="sm"
													onClick={() => cancelInvite(i)}
													disabled={i.optimistic || state === "exiting"}
												>
													{t("organizations.settings.cancelInvite")}
												</Button>
											)}
										</div>
									</li>
								))}
							</ul>
						</div>
					)}
				</CardContent>
			</Card>
		</div>
	);
}
