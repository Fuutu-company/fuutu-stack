"use client";

import { authClient } from "@fuutu/auth/client";
import { createLogger } from "@fuutu/logs";
import {
	ORG_ROLE_HIERARCHY,
	orgCan,
	orgRoles,
	PERMISSIONS,
	toOrgRole,
} from "@fuutu/rbac";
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
	Card,
	CardContent,
	Input,
	PageHeader,
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
	useButtonStatus,
} from "@fuutu/ui";
import { Mail, Sparkles, UserMinus } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { toast } from "sonner";
import {
	invitationRefusalKey,
	planGateMessage,
	type SeatLimit,
	seatLimitFromError,
} from "@/lib/api-error";
import { MembersSkeleton } from "@/modules/app/components/route-skeletons";
import { orpc } from "@/utils/orpc";
import { orgRoleLabel } from "./org-role-label";
import {
	useFullOrganization,
	useInvalidateOrganization,
} from "./use-full-organization";

const log = createLogger({ scope: "org-members" });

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
};

type FullOrg = {
	id: string;
	name: string;
	slug: string;
	members?: Member[];
	invitations?: Invitation[];
};

/** The destructive action waiting for its confirm dialog. */
type PendingConfirm =
	| { kind: "removeMember"; memberId: string; name: string }
	| { kind: "cancelInvite"; invitationId: string; email: string };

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
	const [inviteRole, setInviteRole] = useState("member");
	const [inviting, setInviting] = useState(false);
	const [inviteError, setInviteError] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	// Set from the server's PAYMENT_REQUIRED answer — seats are never
	// pre-counted here; the auth seat hook is the single source of truth.
	// Once known, Invite waits for a freed seat (QA N12): removing a member
	// or cancelling an invitation clears it.
	const [seatLimit, setSeatLimit] = useState<SeatLimit | null>(null);
	const seatLimitHintId = useId();
	const [busy, setBusy] = useState<string | null>(null);
	// Removing a member and cancelling an invitation ask first. The action
	// outlives `confirmOpen` so the dialog keeps its text while it closes.
	const [confirm, setConfirmState] = useState<PendingConfirm | null>(null);
	const [confirmOpen, setConfirmOpen] = useState(false);
	const setConfirm = (next: PendingConfirm) => {
		setConfirmState(next);
		setConfirmOpen(true);
	};
	const inviteStatus = useButtonStatus(
		inviting,
		inviteError === null && seatLimit === null,
	);

	const currentUserId = session?.user?.id;
	const currentUserRole = org?.members?.find(
		(m) => m.userId === currentUserId,
	)?.role;
	const canManageMembers = currentUserRole
		? orgCan(currentUserRole, PERMISSIONS.INVITE_MEMBER)
		: false;
	// Same permission the updateRole procedure checks server-side.
	const canChangeRoles = currentUserRole
		? orgCan(currentUserRole, PERMISSIONS.ORGANIZATION.UPDATE)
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
	const ownerCount =
		org?.members?.filter((m) => toOrgRole(m.role) === "owner").length ?? 0;

	// Same rules as the invite / updateRole procedures: kit ranks, and app
	// roles (app-org-roles.ts) only when the actor holds all their grants.
	function roleOptionsFor(m: Member): string[] {
		if (!canChangeRoles || !currentUserRole || m.userId === currentUserId) {
			return [];
		}
		// The last owner keeps the role — an org always needs one.
		if (toOrgRole(m.role) === "owner" && ownerCount <= 1) return [];
		const options = orgRoles().assignable(currentUserRole, m.role);
		if (!options.some((role) => role !== m.role)) return [];
		// The select shows the current role even when the actor may not assign it.
		return options.includes(m.role) ? options : [m.role, ...options];
	}
	// Invite: member-ranked roles the actor may hand out (owners are never
	// invited from here; admins only by name).
	const inviteRoles = currentUserRole
		? orgRoles()
				.assignable(currentUserRole)
				.filter((role) => role !== "owner")
		: [];

	const roleLabel = (role: string) => orgRoleLabel(t, role);
	// Mirrors the remove procedure: never an owner; below owner only lower
	// ranks whose app-role grants the actor holds too.
	function canRemove(m: Member): boolean {
		if (!canManageMembers || !currentUserRole) return false;
		const target = toOrgRole(m.role);
		if (target === "owner") return false;
		if (toOrgRole(currentUserRole) === "owner") return true;
		return (
			ORG_ROLE_HIERARCHY.indexOf(target) <
				ORG_ROLE_HIERARCHY.indexOf(toOrgRole(currentUserRole)) &&
			orgRoles().covers(currentUserRole, m.role)
		);
	}

	async function invite(e: React.FormEvent) {
		e.preventDefault();
		if (!org) return;
		setInviting(true);
		setInviteError(null);
		setSeatLimit(null);
		try {
			await orpc.organizations.members.invite.call({
				organizationId: org.id,
				email: inviteEmail,
				role: inviteRole,
			});
			toast.success(
				t("organizations.settings.inviteSent", { email: inviteEmail }),
			);
			setInviteEmail("");
			await load();
		} catch (e) {
			log.error("inviteMember failed", { err: e });
			const limit = seatLimitFromError(e);
			if (limit) {
				setSeatLimit(limit);
				// Every refusal says so, not only the banner (QA N12).
				toast.error(
					t("organizations.settings.seatLimitReached", {
						seats: limit.seatsTotal,
					}),
				);
			} else {
				const refusalKey = invitationRefusalKey(e);
				setInviteError(
					refusalKey
						? t(refusalKey)
						: planGateMessage(e, t, "organizations.settings.failed"),
				);
			}
		} finally {
			setInviting(false);
		}
	}

	async function removeMember(memberId: string, name: string) {
		if (!org) return;
		setBusy(memberId);
		setActionError(null);
		try {
			await orpc.organizations.members.remove.call({
				organizationId: org.id,
				memberIdOrEmail: memberId,
			});
			toast.success(t("organizations.settings.memberRemoved", { name }));
			setSeatLimit(null);
			await load();
		} catch (e) {
			log.error("removeMember failed", { err: e });
			setActionError(planGateMessage(e, t, "organizations.settings.failed"));
		} finally {
			setBusy(null);
		}
	}

	async function changeRole(m: Member, role: string) {
		if (!org || m.role === role) return;
		setBusy(m.id);
		setActionError(null);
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

	async function cancelInvite(id: string, email: string) {
		setBusy(id);
		setActionError(null);
		try {
			await orpc.organizations.invitations.revoke.call({
				invitationId: id,
			});
			toast.success(t("organizations.settings.inviteCancelled", { email }));
			setSeatLimit(null);
			await load();
		} catch (e) {
			log.error("cancelInvite failed", { err: e });
			setActionError(planGateMessage(e, t, "organizations.settings.failed"));
		} finally {
			setBusy(null);
		}
	}

	function confirmPending() {
		if (!confirm) return;
		if (confirm.kind === "removeMember") {
			void removeMember(confirm.memberId, confirm.name);
		} else void cancelInvite(confirm.invitationId, confirm.email);
		setConfirmOpen(false);
	}

	if (loading) {
		return (
			<div className="space-y-6" aria-busy="true">
				<MembersSkeleton />
			</div>
		);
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
								<p id={seatLimitHintId} className="font-medium text-xs">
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
								aria-label={t("organizations.settings.inviteEmailLabel")}
								placeholder={t("organizations.settings.invitePlaceholder")}
								value={inviteEmail}
								onChange={(e) => setInviteEmail(e.target.value)}
								required
								className="flex-1"
							/>
							<Select value={inviteRole} onValueChange={setInviteRole}>
								<SelectTrigger
									aria-label={t("organizations.settings.roleSelectLabel")}
									className="sm:w-32"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{inviteRoles.map((role) => (
										<SelectItem key={role} value={role}>
											{roleLabel(role)}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							<Button
								type="submit"
								status={inviteStatus}
								pendingLabel={t("organizations.settings.sending")}
								disabled={!inviting && (!inviteEmail || seatLimit !== null)}
								aria-describedby={seatLimit ? seatLimitHintId : undefined}
							>
								<Mail className="size-4" />
								{t("organizations.settings.sendInvite")}
							</Button>
						</form>
					)}
					{inviteError && (
						<div className="rounded-md bg-destructive/10 p-3 text-destructive text-sm">
							{inviteError}
						</div>
					)}
					{actionError && (
						<div className="rounded-md bg-destructive/10 p-3 text-destructive text-sm">
							{actionError}
						</div>
					)}

					{members && members.length > 0 && (
						<div>
							<p className="mb-2 font-medium text-sm">
								{t("organizations.settings.activeMembers")}
							</p>
							<ul className="divide-y overflow-hidden rounded-xl border">
								{members.map((m) => {
									const roleOptions = roleOptionsFor(m);
									const memberName = m.user?.name ?? m.user?.email ?? m.userId;
									return (
										<li
											key={m.id}
											className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-3"
										>
											<div className="min-w-0 flex-1 basis-48">
												<p className="truncate font-medium text-sm">
													{memberName}
												</p>
												<p className="break-all text-muted-foreground text-xs">
													{m.user?.email} · {roleLabel(m.role)}
												</p>
											</div>
											<div className="flex shrink-0 items-center gap-2">
												{roleOptions.length > 0 && (
													<Select
														value={m.role}
														onValueChange={(v) => changeRole(m, v)}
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
																	{roleLabel(role)}
																</SelectItem>
															))}
														</SelectContent>
													</Select>
												)}
												{canRemove(m) && (
													<Button
														variant="ghost"
														size="sm"
														onClick={() =>
															setConfirm({
																kind: "removeMember",
																memberId: m.id,
																name: memberName,
															})
														}
														disabled={busy === m.id}
													>
														<UserMinus className="size-4" />
														<span className="sr-only">
															{t("organizations.settings.removeMember")}
														</span>
													</Button>
												)}
											</div>
										</li>
									);
								})}
							</ul>
						</div>
					)}

					{org.invitations?.some((i) => i.status === "pending") && (
						<div>
							<p className="mb-2 font-medium text-sm">
								{t("organizations.settings.pendingInvitations")}
							</p>
							<ul className="divide-y overflow-hidden rounded-xl border">
								{org.invitations
									.filter((i) => i.status === "pending")
									.map((i) => (
										<li
											key={i.id}
											className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-3"
										>
											<div className="min-w-0 flex-1 basis-48">
												<p className="break-all font-medium text-sm">
													{i.email}
												</p>
												<p className="text-muted-foreground text-xs">
													{roleLabel(i.role)}
												</p>
											</div>
											{canManageMembers && (
												<Button
													variant="ghost"
													size="sm"
													onClick={() =>
														setConfirm({
															kind: "cancelInvite",
															invitationId: i.id,
															email: i.email,
														})
													}
													disabled={busy === i.id}
												>
													{t("organizations.settings.cancelInvite")}
												</Button>
											)}
										</li>
									))}
							</ul>
						</div>
					)}
				</CardContent>
			</Card>

			<AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>
							{confirm?.kind === "cancelInvite"
								? t("organizations.settings.cancelInviteTitle", {
										email: confirm.email,
									})
								: t("organizations.settings.removeMemberTitle", {
										name: confirm?.name ?? "",
									})}
						</AlertDialogTitle>
						<AlertDialogDescription>
							{confirm?.kind === "cancelInvite"
								? t("organizations.settings.cancelInviteDescription")
								: t("organizations.settings.removeMemberDescription")}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>
							{confirm?.kind === "cancelInvite"
								? t("organizations.settings.keepInvite")
								: t("common.cancel")}
						</AlertDialogCancel>
						<AlertDialogAction variant="destructive" onClick={confirmPending}>
							{confirm?.kind === "cancelInvite"
								? t("organizations.settings.cancelInviteConfirm")
								: t("organizations.settings.removeMemberConfirm")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}
