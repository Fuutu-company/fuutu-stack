import { describe, expect, it, vi } from "vitest";

vi.mock("../../prisma/client", () => ({
	db: {
		user: {
			findUnique: vi.fn(),
			update: vi.fn(),
		},
		organization: {
			findUnique: vi.fn(),
			findMany: vi.fn(),
			update: vi.fn(),
		},
		invitation: {
			findUnique: vi.fn(),
			count: vi.fn(),
		},
		passkey: {
			count: vi.fn(),
		},
		session: {
			count: vi.fn(),
		},
		member: {
			count: vi.fn(),
			findFirst: vi.fn(),
			findMany: vi.fn(),
		},
		apiKey: {
			create: vi.fn(),
			findMany: vi.fn(),
			count: vi.fn(),
			findUnique: vi.fn(),
			findFirst: vi.fn(),
			update: vi.fn(),
			updateMany: vi.fn(),
			delete: vi.fn(),
		},
		notification: {
			create: vi.fn(),
			findUnique: vi.fn(),
			findMany: vi.fn(),
			count: vi.fn(),
			update: vi.fn(),
			updateMany: vi.fn(),
			deleteMany: vi.fn(),
		},
		webhook: {
			create: vi.fn(),
			findMany: vi.fn(),
			count: vi.fn(),
			findFirst: vi.fn(),
			findUnique: vi.fn(),
			update: vi.fn(),
			delete: vi.fn(),
		},
		webhookDelivery: {
			create: vi.fn(),
			update: vi.fn(),
			findMany: vi.fn(),
			count: vi.fn(),
			updateMany: vi.fn(),
		},
		purchase: {
			findFirst: vi.fn(),
			findMany: vi.fn(),
			update: vi.fn(),
		},
		invoice: {
			create: vi.fn(),
			upsert: vi.fn(),
		},
		$queryRaw: vi.fn(),
		$executeRaw: vi.fn(),
	},
}));

import { db } from "../../prisma/client";
import * as apiKeyQueries from "../../prisma/queries/api-key";
import * as invoiceQueries from "../../prisma/queries/invoice";
import * as notificationQueries from "../../prisma/queries/notification";
import * as organizationQueries from "../../prisma/queries/organization";
import * as purchaseQueries from "../../prisma/queries/purchase";
import * as userQueries from "../../prisma/queries/user";
import * as webhookQueries from "../../prisma/queries/webhook";

describe("DB query functions - smoke tests", () => {
	describe("user queries", () => {
		it("getAccountSecurityStatus counts passkeys and unexpired sessions", async () => {
			vi.mocked(db.user.findUnique).mockResolvedValueOnce({
				emailVerified: true,
				twoFactorEnabled: null,
			} as never);
			vi.mocked(db.passkey.count).mockResolvedValueOnce(2);
			vi.mocked(db.session.count).mockResolvedValueOnce(3);
			await expect(
				userQueries.getAccountSecurityStatus("user-1"),
			).resolves.toEqual({
				emailVerified: true,
				twoFactorEnabled: false,
				passkeys: 2,
				activeSessions: 3,
			});
			expect(db.passkey.count).toHaveBeenCalledWith({
				where: { userId: "user-1" },
			});
			expect(db.session.count).toHaveBeenCalledWith({
				where: { userId: "user-1", expiresAt: { gt: expect.any(Date) } },
			});
		});

		it("getAccountSecurityStatus is null for an unknown user", async () => {
			vi.mocked(db.user.findUnique).mockResolvedValueOnce(null);
			vi.mocked(db.passkey.count).mockResolvedValueOnce(0);
			vi.mocked(db.session.count).mockResolvedValueOnce(0);
			await expect(
				userQueries.getAccountSecurityStatus("nobody"),
			).resolves.toBeNull();
		});

		it("exports getUserById function", () => {
			expect(typeof userQueries.getUserById).toBe("function");
		});

		it("exports getUserByEmail function", () => {
			expect(typeof userQueries.getUserByEmail).toBe("function");
		});

		it("exports getUserByUsername function", () => {
			expect(typeof userQueries.getUserByUsername).toBe("function");
		});

		it("exports setOnboardingComplete function", () => {
			expect(typeof userQueries.setOnboardingComplete).toBe("function");
		});

		it("exports setLastActiveOrganization function", () => {
			expect(typeof userQueries.setLastActiveOrganization).toBe("function");
		});

		it("exports setPaymentsCustomerId function", () => {
			expect(typeof userQueries.setPaymentsCustomerId).toBe("function");
		});
	});

	describe("organization queries", () => {
		it("exports getOrganizationBySlug function", () => {
			expect(typeof organizationQueries.getOrganizationBySlug).toBe("function");
		});

		it("exports getOrganizationById function", () => {
			expect(typeof organizationQueries.getOrganizationById).toBe("function");
		});

		it("exports listOrganizationsForUser function", () => {
			expect(typeof organizationQueries.listOrganizationsForUser).toBe(
				"function",
			);
		});

		it("exports setOrganizationPaymentsCustomerId function", () => {
			expect(typeof organizationQueries.setOrganizationPaymentsCustomerId).toBe(
				"function",
			);
		});

		it("exports getInvitationOrganizationId function", () => {
			expect(typeof organizationQueries.getInvitationOrganizationId).toBe(
				"function",
			);
		});

		it("isOrganizationMember scopes the lookup to user AND org", async () => {
			vi.mocked(db.member.count).mockResolvedValueOnce(1);
			await expect(
				organizationQueries.isOrganizationMember("user-1", "org-1"),
			).resolves.toBe(true);
			expect(db.member.count).toHaveBeenCalledWith({
				where: { userId: "user-1", organizationId: "org-1" },
			});
		});

		it("isOrganizationMember is false without a membership row", async () => {
			vi.mocked(db.member.count).mockResolvedValueOnce(0);
			await expect(
				organizationQueries.isOrganizationMember("user-1", "org-2"),
			).resolves.toBe(false);
		});

		it("hasAcceptedInvitation looks for an accepted invitation of that address to that org", async () => {
			vi.mocked(db.invitation.count).mockResolvedValueOnce(1);
			await expect(
				organizationQueries.hasAcceptedInvitation({
					email: "Ada@Example.com",
					organizationId: "org-1",
				}),
			).resolves.toBe(true);
			expect(db.invitation.count).toHaveBeenCalledWith({
				where: {
					organizationId: "org-1",
					email: { equals: "Ada@Example.com", mode: "insensitive" },
					status: "accepted",
				},
			});
		});

		it("hasAcceptedInvitation is false without one", async () => {
			vi.mocked(db.invitation.count).mockResolvedValueOnce(0);
			await expect(
				organizationQueries.hasAcceptedInvitation({
					email: "ada@example.com",
					organizationId: "org-2",
				}),
			).resolves.toBe(false);
		});

		it("findOrganizationMember matches id, user id or email inside that org only", async () => {
			vi.mocked(db.member.findFirst).mockResolvedValueOnce({
				id: "member-0",
				userId: "user-0",
				role: "owner",
				user: { email: "owner@example.com" },
			} as never);
			await expect(
				organizationQueries.findOrganizationMember("org-1", "member-0"),
			).resolves.toEqual({
				id: "member-0",
				userId: "user-0",
				role: "owner",
				email: "owner@example.com",
			});
			expect(db.member.findFirst).toHaveBeenCalledWith({
				where: {
					organizationId: "org-1",
					OR: [
						{ id: "member-0" },
						{ userId: "member-0" },
						{ user: { email: "member-0" } },
					],
				},
				select: {
					id: true,
					userId: true,
					role: true,
					user: { select: { email: true } },
				},
			});
		});

		it("findOrganizationMember is null when nothing matches", async () => {
			vi.mocked(db.member.findFirst).mockResolvedValueOnce(null);
			await expect(
				organizationQueries.findOrganizationMember("org-1", "nope"),
			).resolves.toBeNull();
		});

		it("getOrganizationMemberRole returns the role of the user in that org", async () => {
			vi.mocked(db.member.findFirst).mockResolvedValueOnce({
				role: "admin",
			} as never);
			await expect(
				organizationQueries.getOrganizationMemberRole("org-1", "user-1"),
			).resolves.toBe("admin");
			expect(db.member.findFirst).toHaveBeenCalledWith({
				where: { organizationId: "org-1", userId: "user-1" },
				select: { role: true },
			});
		});

		it("getOrganizationMemberRole is null without a membership row", async () => {
			vi.mocked(db.member.findFirst).mockResolvedValueOnce(null);
			await expect(
				organizationQueries.getOrganizationMemberRole("org-2", "user-1"),
			).resolves.toBeNull();
		});

		it("listOrganizationCardsForUser adds logo, role and member count", async () => {
			vi.mocked(db.member.findMany).mockResolvedValueOnce([
				{
					role: "admin",
					organization: {
						id: "org-1",
						name: "Acme",
						slug: "acme",
						logo: null,
						_count: { members: 4 },
					},
				},
			] as never);
			await expect(
				organizationQueries.listOrganizationCardsForUser("user-1"),
			).resolves.toEqual([
				{
					id: "org-1",
					name: "Acme",
					slug: "acme",
					logo: null,
					role: "admin",
					memberCount: 4,
				},
			]);
			expect(db.member.findMany).toHaveBeenCalledWith(
				expect.objectContaining({ where: { userId: "user-1" } }),
			);
		});

		it("listMembershipsForUser flattens org + role for the user only", async () => {
			vi.mocked(db.member.findMany).mockResolvedValueOnce([
				{
					role: "owner",
					organization: { id: "org-1", name: "Acme", slug: "acme" },
				},
			] as never);
			await expect(
				organizationQueries.listMembershipsForUser("user-1"),
			).resolves.toEqual([
				{ id: "org-1", name: "Acme", slug: "acme", role: "owner" },
			]);
			expect(db.member.findMany).toHaveBeenCalledWith(
				expect.objectContaining({ where: { userId: "user-1" } }),
			);
		});
	});

	describe("api-key queries", () => {
		it("exports createApiKey function", () => {
			expect(typeof apiKeyQueries.createApiKey).toBe("function");
		});

		it("exports listApiKeys function", () => {
			expect(typeof apiKeyQueries.listApiKeys).toBe("function");
		});

		it("exports countApiKeys function", () => {
			expect(typeof apiKeyQueries.countApiKeys).toBe("function");
		});

		it("exports listOrgApiKeys function", () => {
			expect(typeof apiKeyQueries.listOrgApiKeys).toBe("function");
		});

		it("exports countOrgApiKeys function", () => {
			expect(typeof apiKeyQueries.countOrgApiKeys).toBe("function");
		});

		it("exports verifyApiKey function", () => {
			expect(typeof apiKeyQueries.verifyApiKey).toBe("function");
		});

		it("exports getApiKey function", () => {
			expect(typeof apiKeyQueries.getApiKey).toBe("function");
		});

		it("exports revokeApiKey function", () => {
			expect(typeof apiKeyQueries.revokeApiKey).toBe("function");
		});

		it("exports deleteApiKey function", () => {
			expect(typeof apiKeyQueries.deleteApiKey).toBe("function");
		});

		it("revokeOrgApiKeysForUser revokes only that user's live keys in that org", async () => {
			vi.mocked(db.apiKey.updateMany).mockResolvedValue({ count: 2 });
			await expect(
				apiKeyQueries.revokeOrgApiKeysForUser("org-1", "user-1"),
			).resolves.toBe(2);
			expect(db.apiKey.updateMany).toHaveBeenCalledWith({
				where: { organizationId: "org-1", userId: "user-1", revokedAt: null },
				data: { revokedAt: expect.any(Date) },
			});
		});

		it("revokeApiKeysForUser revokes every live key the user holds (personal and org)", async () => {
			vi.mocked(db.apiKey.updateMany).mockResolvedValue({ count: 3 });
			await expect(apiKeyQueries.revokeApiKeysForUser("user-1")).resolves.toBe(
				3,
			);
			expect(db.apiKey.updateMany).toHaveBeenCalledWith({
				where: { userId: "user-1", revokedAt: null },
				data: { revokedAt: expect.any(Date) },
			});
		});
	});

	describe("notification queries", () => {
		it("exports createNotification function", () => {
			expect(typeof notificationQueries.createNotification).toBe("function");
		});

		it("exports findNotificationById function", () => {
			expect(typeof notificationQueries.findNotificationById).toBe("function");
		});

		it("exports notificationExists function", () => {
			expect(typeof notificationQueries.notificationExists).toBe("function");
		});

		it("exports listNotifications function", () => {
			expect(typeof notificationQueries.listNotifications).toBe("function");
		});

		it("exports getUnreadCount function", () => {
			expect(typeof notificationQueries.getUnreadCount).toBe("function");
		});

		it("exports countNotifications function", () => {
			expect(typeof notificationQueries.countNotifications).toBe("function");
		});

		it("exports markRead function", () => {
			expect(typeof notificationQueries.markRead).toBe("function");
		});

		it("exports markAllRead function", () => {
			expect(typeof notificationQueries.markAllRead).toBe("function");
		});

		it("markUnread clears readAt only on the owner's row", async () => {
			vi.mocked(db.notification.updateMany).mockResolvedValueOnce({
				count: 1,
			} as never);

			expect(await notificationQueries.markUnread("n-1", "user-1")).toBe(true);
			expect(db.notification.updateMany).toHaveBeenCalledWith({
				where: { id: "n-1", userId: "user-1" },
				data: { readAt: null },
			});
		});

		it("markUnread returns false when the row is missing or not owned", async () => {
			vi.mocked(db.notification.updateMany).mockResolvedValueOnce({
				count: 0,
			} as never);
			expect(await notificationQueries.markUnread("n-1", "user-2")).toBe(false);
		});

		it("deleteNotification removes only the owner's row", async () => {
			vi.mocked(db.notification.deleteMany).mockResolvedValueOnce({
				count: 1,
			} as never);

			expect(
				await notificationQueries.deleteNotification("n-1", "user-1"),
			).toBe(true);
			expect(db.notification.deleteMany).toHaveBeenCalledWith({
				where: { id: "n-1", userId: "user-1" },
			});
		});

		it("deleteNotification returns false when the row is missing or not owned", async () => {
			vi.mocked(db.notification.deleteMany).mockResolvedValueOnce({
				count: 0,
			} as never);
			expect(
				await notificationQueries.deleteNotification("n-1", "user-2"),
			).toBe(false);
		});
	});

	describe("purchase queries", () => {
		it("exports getPurchaseByCheckoutEventId function", () => {
			expect(typeof purchaseQueries.getPurchaseByCheckoutEventId).toBe(
				"function",
			);
		});

		it("looks the purchase up by provider + checkoutEventId (partial unique index)", async () => {
			const row = { id: "pur_1", provider: "creem" };
			vi.mocked(db.purchase.findFirst).mockResolvedValueOnce(row as never);

			const found = await purchaseQueries.getPurchaseByCheckoutEventId(
				"creem",
				"evt_123",
			);

			expect(found).toEqual(row);
			expect(db.purchase.findFirst).toHaveBeenCalledWith({
				where: { provider: "creem", checkoutEventId: "evt_123" },
			});
		});

		it("returns null when no purchase matches the event id", async () => {
			vi.mocked(db.purchase.findFirst).mockResolvedValueOnce(null as never);
			expect(
				await purchaseQueries.getPurchaseByCheckoutEventId("creem", "evt_x"),
			).toBeNull();
		});

		it("updatePurchase writes quantity when given", async () => {
			vi.mocked(db.purchase.update).mockResolvedValueOnce({} as never);

			await purchaseQueries.updatePurchase({ id: "pur_1", quantity: 5 });

			expect(db.purchase.update).toHaveBeenCalledWith({
				where: { id: "pur_1" },
				data: { quantity: 5 },
			});
		});

		it("getActiveSubscriptionForUser gates on ACTIVE/TRIALING or SCHEDULED_CANCEL within period", async () => {
			vi.mocked(db.purchase.findFirst).mockResolvedValueOnce(null as never);

			await purchaseQueries.getActiveSubscriptionForUser("user_1");

			const where = vi
				.mocked(db.purchase.findFirst)
				.mock.calls.at(-1)?.[0] as unknown as {
				where: {
					userId: string;
					type: string;
					OR: [
						{ status: { in: string[] } },
						{
							status: string;
							currentPeriodEnd: { gt: Date };
						},
					];
				};
			};
			expect(where.where.userId).toBe("user_1");
			expect(where.where.type).toBe("SUBSCRIPTION");
			expect(where.where.OR[0].status.in).toEqual(["ACTIVE", "TRIALING"]);
			expect(where.where.OR[1].status).toBe("SCHEDULED_CANCEL");
			// gt is evaluated per call — must be a fresh "now", not stale
			expect(
				Math.abs(where.where.OR[1].currentPeriodEnd.gt.getTime() - Date.now()),
			).toBeLessThan(5000);
		});

		it("getActiveSubscriptionForOrganization uses the same access-gating filter", async () => {
			vi.mocked(db.purchase.findFirst).mockResolvedValueOnce(null as never);

			await purchaseQueries.getActiveSubscriptionForOrganization("org_1");

			const where = vi
				.mocked(db.purchase.findFirst)
				.mock.calls.at(-1)?.[0] as unknown as {
				where: { organizationId: string; OR: unknown[] };
			};
			expect(where.where.organizationId).toBe("org_1");
			expect(where.where.OR).toHaveLength(2);
		});

		it("getActiveSubscriptionFor* return the newest access-gating subscription", async () => {
			// Two active subscriptions (an upgrade whose old-sub cancel failed,
			// or a base plan plus an add-on) — the newest one must win, not
			// whichever row Postgres happens to return first.
			vi.mocked(db.purchase.findFirst).mockResolvedValue(null as never);

			await purchaseQueries.getActiveSubscriptionForUser("user_1");
			expect(
				vi.mocked(db.purchase.findFirst).mock.calls.at(-1)?.[0],
			).toMatchObject({ orderBy: [{ createdAt: "desc" }, { id: "asc" }] });

			await purchaseQueries.getActiveSubscriptionForOrganization("org_1");
			expect(
				vi.mocked(db.purchase.findFirst).mock.calls.at(-1)?.[0],
			).toMatchObject({ orderBy: [{ createdAt: "desc" }, { id: "asc" }] });
		});

		it("getActiveSubscriptionsForOwner lists every access-gating subscription of one owner, newest first", async () => {
			vi.mocked(db.purchase.findMany).mockResolvedValueOnce([] as never);

			await purchaseQueries.getActiveSubscriptionsForOwner({
				organizationId: "org_1",
			});

			const args = vi.mocked(db.purchase.findMany).mock.calls.at(-1)?.[0] as
				| {
						where: {
							organizationId?: string;
							userId?: string;
							type: string;
							OR: unknown[];
						};
						orderBy: unknown;
				  }
				| undefined;
			expect(args?.where.organizationId).toBe("org_1");
			expect(args?.where.userId).toBeUndefined();
			expect(args?.where.type).toBe("SUBSCRIPTION");
			expect(args?.where.OR).toHaveLength(2);
			expect(args?.orderBy).toEqual([{ createdAt: "desc" }, { id: "asc" }]);

			vi.mocked(db.purchase.findMany).mockResolvedValueOnce([] as never);
			await purchaseQueries.getActiveSubscriptionsForOwner({
				userId: "user_1",
			});
			const userArgs = vi.mocked(db.purchase.findMany).mock.calls.at(-1)?.[0] as
				| { where: { organizationId?: string; userId?: string } }
				| undefined;
			expect(userArgs?.where.userId).toBe("user_1");
			expect(userArgs?.where.organizationId).toBeUndefined();
		});

		it("getActiveOneTimePlanPurchase finds an ACTIVE one-time purchase of a plan product", async () => {
			vi.mocked(db.purchase.findFirst).mockResolvedValueOnce({
				id: "p_lifetime",
			} as never);

			const found = await purchaseQueries.getActiveOneTimePlanPurchase(
				{ userId: "user_1" },
				["price_lifetime"],
			);

			expect(found).toEqual({ id: "p_lifetime" });
			expect(db.purchase.findFirst).toHaveBeenLastCalledWith({
				where: {
					userId: "user_1",
					type: "ONE_TIME",
					status: "ACTIVE",
					productId: { in: ["price_lifetime"] },
				},
				orderBy: [{ createdAt: "desc" }, { id: "asc" }],
			});
		});

		it("getActiveOneTimePlanPurchase scopes to an organization owner", async () => {
			vi.mocked(db.purchase.findFirst).mockResolvedValueOnce(null as never);

			await purchaseQueries.getActiveOneTimePlanPurchase(
				{ organizationId: "org_1" },
				["price_lifetime"],
			);

			const args = vi.mocked(db.purchase.findFirst).mock.calls.at(-1)?.[0] as
				| { where: Record<string, unknown> }
				| undefined;
			expect(args?.where.organizationId).toBe("org_1");
			expect(args?.where).not.toHaveProperty("userId");
		});

		it("getActiveOneTimePlanPurchase skips the query when no plan product ids are given", async () => {
			vi.mocked(db.purchase.findFirst).mockClear();

			expect(
				await purchaseQueries.getActiveOneTimePlanPurchase(
					{ userId: "user_1" },
					[],
				),
			).toBeNull();
			expect(db.purchase.findFirst).not.toHaveBeenCalled();
		});
	});

	describe("invoice queries", () => {
		const invoiceInput = {
			userId: "user_1",
			organizationId: "org_1",
			providerInvoiceId: "stripe:in_1",
			amount: "19.00",
			status: "paid",
			issuedAt: new Date("2026-01-01T00:00:00.000Z"),
		};

		it("upserts atomically keyed on providerInvoiceId", async () => {
			vi.mocked(db.invoice.upsert).mockResolvedValueOnce({
				id: "inv_1",
			} as never);

			await invoiceQueries.upsertInvoiceByProviderId(invoiceInput);

			// Atomic upsert — a read-then-write would race concurrent invoice
			// events and duplicate rows under the unique constraint.
			expect(db.invoice.upsert).toHaveBeenCalledWith(
				expect.objectContaining({
					where: { providerInvoiceId: "stripe:in_1" },
					create: expect.objectContaining({
						providerInvoiceId: "stripe:in_1",
						userId: "user_1",
					}),
					update: expect.objectContaining({ status: "paid" }),
				}),
			);
		});

		it("plain-creates when no providerInvoiceId is given", async () => {
			vi.mocked(db.invoice.upsert).mockClear();
			vi.mocked(db.invoice.create).mockResolvedValueOnce({
				id: "inv_2",
			} as never);

			await invoiceQueries.upsertInvoiceByProviderId({
				...invoiceInput,
				providerInvoiceId: null,
			});

			expect(db.invoice.create).toHaveBeenCalled();
			expect(db.invoice.upsert).not.toHaveBeenCalled();
		});
	});

	describe("webhook queries", () => {
		it("exports createWebhook function", () => {
			expect(typeof webhookQueries.createWebhook).toBe("function");
		});

		it("exports listWebhooks function", () => {
			expect(typeof webhookQueries.listWebhooks).toBe("function");
		});

		it("exports countWebhooks function", () => {
			expect(typeof webhookQueries.countWebhooks).toBe("function");
		});

		it("exports getWebhook function", () => {
			expect(typeof webhookQueries.getWebhook).toBe("function");
		});

		it("exports getWebhookForDelivery function", () => {
			expect(typeof webhookQueries.getWebhookForDelivery).toBe("function");
		});

		it("exports updateWebhook function", () => {
			expect(typeof webhookQueries.updateWebhook).toBe("function");
		});

		it("exports deleteWebhook function", () => {
			expect(typeof webhookQueries.deleteWebhook).toBe("function");
		});

		it("exports recordDelivery function", () => {
			expect(typeof webhookQueries.recordDelivery).toBe("function");
		});

		it("exports updateDeliveryStatus function", () => {
			expect(typeof webhookQueries.updateDeliveryStatus).toBe("function");
		});

		it("exports listDeliveries function", () => {
			expect(typeof webhookQueries.listDeliveries).toBe("function");
		});

		it("listDeliveries never selects the stored response body or payload", async () => {
			vi.mocked(db.webhookDelivery.findMany).mockResolvedValueOnce([] as never);

			await webhookQueries.listDeliveries("wh-1");

			const args = vi
				.mocked(db.webhookDelivery.findMany)
				.mock.calls.at(-1)?.[0];
			expect(args?.select).toBeDefined();
			expect(args?.select).not.toHaveProperty("responseBody");
			expect(args?.select).not.toHaveProperty("payload");
			expect(args?.select).toMatchObject({
				id: true,
				eventType: true,
				status: true,
				responseCode: true,
				attemptedAt: true,
			});
		});

		it("exports countDeliveries function", () => {
			expect(typeof webhookQueries.countDeliveries).toBe("function");
		});

		it("exports claimPendingDeliveries function", () => {
			expect(typeof webhookQueries.claimPendingDeliveries).toBe("function");
		});

		it("claimPendingDeliveries stamps attemptedAt at claim time", async () => {
			vi.mocked(db.$queryRaw).mockResolvedValueOnce([] as never);

			await webhookQueries.claimPendingDeliveries(10);

			const calls = vi.mocked(db.$queryRaw).mock.calls;
			const [strings, ...values] = calls.at(-1) as unknown as [
				TemplateStringsArray,
				...number[],
			];
			const sql = strings.join(" ");
			// Staleness for recoverStaleDeliveries is measured from the claim —
			// without this stamp a still-in-flight row could be recycled early.
			expect(sql).toContain('"attemptedAt" = NOW()');
			expect(sql).toContain("status = 'processing'");
			expect(values).toEqual([10]);
		});

		it("exports recoverStaleDeliveries function", () => {
			expect(typeof webhookQueries.recoverStaleDeliveries).toBe("function");
		});

		it("recoverStaleDeliveries consumes retry budget: increments attempt, schedules backoff, fails exhausted rows", async () => {
			vi.mocked(db.$executeRaw).mockResolvedValueOnce(2 as never);

			const result = await webhookQueries.recoverStaleDeliveries({
				timeoutMs: 60_000,
				maxRetries: 5,
				retryBaseDelayMs: 1000,
				maxRetryDelayMs: 3_600_000,
			});

			expect(result).toEqual({ count: 2 });
			const [strings, ...values] = vi.mocked(db.$executeRaw).mock
				.calls[0] as unknown as [TemplateStringsArray, ...number[]];
			const sql = strings.join(" ");
			// A crashed attempt is still an attempt — it must consume budget.
			expect(sql).toContain('"attempt" = "attempt" + 1');
			// Rows past maxRetries go terminal instead of looping forever.
			expect(sql).toContain("'failed'");
			// Recovered rows get a backoff nextRetryAt (same exponential +
			// jitter formula as retry.ts), not an immediate re-claim.
			expect(sql).toContain('POWER(2, "attempt" + 1)');
			expect(sql).toContain("INTERVAL '1 millisecond'");
			expect(values).toEqual([5, 5, 1000, 3_600_000, 5, 60_000]);
		});

		it("exports listActiveWebhooksByOrg function", () => {
			expect(typeof webhookQueries.listActiveWebhooksByOrg).toBe("function");
		});
	});
});

describe("DB query index exports", () => {
	it("re-exports all query modules", async () => {
		const queries = (await vi.importActual("../../prisma/queries")) as Record<
			string,
			unknown
		>;

		expect(queries).toHaveProperty("getUserById");
		expect(queries).toHaveProperty("getOrganizationBySlug");
		expect(queries).toHaveProperty("createApiKey");
		expect(queries).toHaveProperty("createNotification");
		expect(queries).toHaveProperty("createWebhook");
	});
});
