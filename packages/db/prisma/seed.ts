/**
 * Development seed (`pnpm db:seed`): demo users (password `DevPassword!2345`), the "Acme" org and demo data.
 * Refuses production and non-local database hosts (`postgres` only with `FUUTU_ALLOW_SEED=1`).
 * Docs: concepts/database
 */
import { randomBytes, randomUUID } from "node:crypto";
import { hashPassword } from "@better-auth/utils/password";
import { env } from "@fuutu/env/saas";
import { resolveAuditEvent } from "@fuutu/logs";
import { sha256 } from "@fuutu/utils/hash";
import { appSeed, appSeedConfig } from "./app-seed";
import { db } from "./client";
import { seedInvoiceCurrency } from "./seed-context";
import { assertLocalHost } from "./seed-guards";

// Marked rows are inserted only while none exist, so re-runs stay idempotent.
const DEMO_ACTIVITY_MARKER = "demo-activity";
// seed-demo-data-guard checks this plan's CREDITS and price env var.
const DEMO_PLAN_ID = "pro";
// = CREDITS.pro.ai_tokens; the seed cannot import payments, seed-demo-data-guard keeps them aligned.
const DEMO_AI_TOKENS_GRANTED = 500_000;
// = CREDITS.pro.api_calls; provider-subscription credits come only from webhooks, so seed them.
const DEMO_API_CALLS_GRANTED = 50_000;
const DAY_MS = 1000 * 60 * 60 * 24;
// = BILLING_CURRENCY; seed-currency-guard keeps them aligned.
const INVOICE_CURRENCY = seedInvoiceCurrency(appSeedConfig);

function seedAuditEvent(eventId: string, scope: "org" | "user" | "system") {
	const definition = resolveAuditEvent(eventId);
	return {
		eventId,
		category: definition.category,
		severity: definition.severity,
		scope,
		actorType: "user",
		source: "app",
	};
}

// [days ago, minutes before the seed time, actor, kit-emitted event id]
const DEMO_AUDIT_ACTIVITY: [number, number, "admin" | "member", string][] = [
	[0, 20, "admin", "auth.session.created"],
	[0, 95, "member", "auth.session.created"],
	[1, 30, "admin", "auth.session.created"],
	[1, 240, "member", "auth.session.created"],
	[2, 60, "admin", "auth.session.created"],
	[3, 45, "admin", "auth.session.created"],
	[3, 300, "member", "auth.session.created"],
	[4, 120, "admin", "org.invitation.created"],
	[4, 90, "member", "org.invitation.accepted"],
	[5, 15, "admin", "auth.session.created"],
	[6, 200, "member", "auth.session.created"],
	[7, 50, "admin", "auth.session.created"],
	[8, 10, "admin", "auth.session.created"],
	[8, 360, "member", "auth.session.created"],
	[9, 80, "admin", "auth.session.created"],
	[10, 140, "admin", "auth.session.created"],
	[11, 25, "member", "auth.session.created"],
	[12, 70, "admin", "auth.session.created"],
	[13, 180, "admin", "org.invitation.created"],
	[13, 150, "member", "auth.session.created"],
	[14, 40, "admin", "auth.session.created"],
	[15, 260, "member", "auth.session.created"],
	[16, 35, "admin", "auth.session.created"],
	[17, 110, "admin", "auth.session.created"],
	[18, 55, "member", "auth.session.created"],
	[19, 15, "admin", "auth.session.created"],
	[20, 320, "admin", "auth.session.created"],
	[21, 90, "member", "auth.session.created"],
	[22, 45, "admin", "auth.session.created"],
	[23, 130, "admin", "auth.session.created"],
	[24, 75, "member", "auth.session.created"],
	[25, 20, "admin", "auth.session.created"],
	[26, 210, "admin", "auth.session.created"],
	[27, 60, "admin", "org.create"],
	[28, 300, "member", "auth.sign_up"],
	[28, 360, "admin", "auth.sign_up"],
];

// [days ago, minutes before the seed time, tokens consumed]
const DEMO_AI_USAGE: [number, number, number][] = [
	[0, 40, 1_850],
	[1, 120, 3_200],
	[3, 60, 2_400],
	[5, 200, 4_100],
	[7, 30, 1_200],
	[9, 90, 5_600],
	[11, 150, 2_750],
	[13, 45, 3_900],
	[15, 240, 1_650],
	[18, 75, 6_300],
	[20, 20, 2_100],
	[23, 180, 4_450],
	[25, 100, 3_050],
	[28, 60, 2_600],
];

// Hashes must come from `@better-auth/utils/password`: a hand-rolled scrypt
// (default `r=8`) produces hashes that do not verify.
async function main() {
	if (env.NODE_ENV === "production") {
		throw new Error(
			"Refusing to seed in production. Set NODE_ENV=development.",
		);
	}

	assertLocalHost(env.DATABASE_URL, "database", {
		allowComposeHost: env.FUUTU_ALLOW_SEED === "1",
	});

	console.log("Seeding development data…");

	// Fixed ids keep a fresh seed looking the same (visual baselines).
	const adminId = "7c4f2a9e-3b1d-4e8a-9f60-2d5b8c1e4a73";
	const memberId = "b2e8d415-6a9c-4f37-8e21-c5a7f903d6b8";
	const twoFactorId = "4d91c6f2-8e5a-4b03-a7d4-1f6e2b9c8a50";
	const inviteeId = "e6a3b7d0-2c48-4f9e-b1a5-8d7c3e0f6b29";
	const orgId = "9a1e5c3b-7f2d-4a86-8c4e-0b6d9f2a7e15";
	const password = await hashPassword("DevPassword!2345");
	// Distinct `createdAt` values keep list order stable for screenshots and tests.
	const seedStart = Date.now();
	const at = (n: number) => new Date(seedStart - (100 - n) * 1000);

	await db.user.upsert({
		where: { email: "admin@fuutu.local" },
		update: {},
		create: {
			id: adminId,
			email: "admin@fuutu.local",
			name: "Admin User",
			emailVerified: true,
			role: "admin",
			onboardingComplete: true,
			accounts: {
				create: {
					id: randomUUID(),
					accountId: adminId,
					providerId: "credential",
					password,
				},
			},
		},
	});

	await db.user.upsert({
		where: { email: "member@fuutu.local" },
		update: {},
		create: {
			id: memberId,
			email: "member@fuutu.local",
			name: "Member User",
			emailVerified: true,
			role: "member",
			onboardingComplete: true,
			accounts: {
				create: {
					id: randomUUID(),
					accountId: memberId,
					providerId: "credential",
					password,
				},
			},
		},
	});

	await db.user.upsert({
		where: { email: "two-factor@fuutu.local" },
		update: {},
		create: {
			id: twoFactorId,
			email: "two-factor@fuutu.local",
			name: "Two-Factor Demo",
			emailVerified: true,
			role: "member",
			onboardingComplete: true,
			accounts: {
				create: {
					id: randomUUID(),
					accountId: twoFactorId,
					providerId: "credential",
					password,
				},
			},
		},
	});

	await db.user.upsert({
		where: { email: "invitee@fuutu.local" },
		update: {},
		create: {
			id: inviteeId,
			email: "invitee@fuutu.local",
			name: "Invited Teammate",
			emailVerified: true,
			role: "member",
			onboardingComplete: false,
			accounts: {
				create: {
					id: randomUUID(),
					accountId: inviteeId,
					providerId: "credential",
					password,
				},
			},
		},
	});

	await db.organization.upsert({
		where: { slug: "acme" },
		update: {},
		create: {
			id: orgId,
			name: "Acme",
			slug: "acme",
			createdAt: at(1),
			members: {
				create: [
					{
						id: randomUUID(),
						userId: adminId,
						role: "owner",
						createdAt: at(2),
					},
					{
						id: randomUUID(),
						userId: memberId,
						role: "member",
						createdAt: at(3),
					},
				],
			},
		},
	});

	// Upserts are keyed by email/slug, so older dev DBs keep their own ids:
	// every FK below must use these resolved ids.
	const admin = await db.user.findUnique({
		where: { email: "admin@fuutu.local" },
		select: { id: true },
	});
	const member = await db.user.findUnique({
		where: { email: "member@fuutu.local" },
		select: { id: true },
	});
	const acme = await db.organization.findUnique({
		where: { slug: "acme" },
		select: { id: true },
	});
	if (!admin || !member || !acme) {
		throw new Error(
			"Seed prerequisites missing: admin/member user or acme org",
		);
	}

	const existingLogs = await db.auditLog.count();
	if (existingLogs === 0) {
		await db.auditLog.createMany({
			data: [
				{
					...seedAuditEvent("auth.session.created", "org"),
					userId: admin.id,
					organizationId: acme.id,
					createdAt: at(11),
					ip: "127.0.0.1",
				},
				{
					...seedAuditEvent("auth.session.created", "org"),
					userId: member.id,
					organizationId: acme.id,
					createdAt: at(12),
					ip: "127.0.0.1",
				},
				{
					...seedAuditEvent("org.created", "org"),
					userId: admin.id,
					organizationId: acme.id,
					targetType: "organization",
					targetId: acme.id,
					createdAt: at(13),
				},
				{
					...seedAuditEvent("org.invitation.created", "org"),
					userId: admin.id,
					organizationId: acme.id,
					createdAt: at(14),
					metadata: { role: "member" },
				},
				{
					...seedAuditEvent("org.invitation.accepted", "org"),
					userId: member.id,
					organizationId: acme.id,
					createdAt: at(15),
				},
			],
		});
	}

	// Guarded by its own marker so DBs with existing audit rows get it too.
	const demoActivity = await db.auditLog.count({
		where: { metadata: { path: ["seed"], equals: DEMO_ACTIVITY_MARKER } },
	});
	if (demoActivity === 0) {
		await db.auditLog.createMany({
			data: DEMO_AUDIT_ACTIVITY.map(([daysAgo, minutes, actor, eventId]) => ({
				...seedAuditEvent(eventId, "org"),
				userId: actor === "admin" ? admin.id : member.id,
				organizationId: acme.id,
				createdAt: new Date(seedStart - daysAgo * DAY_MS - minutes * 60_000),
				metadata: { seed: DEMO_ACTIVITY_MARKER },
			})),
		});
	}

	// Unset env falls back to a placeholder the app maps to Free.
	const proPriceId =
		env.PAYMENTS_PRO_PRICE_ID ?? `seed_product_${DEMO_PLAN_ID}`;
	const acmeOnPro = Boolean(env.PAYMENTS_PRO_PRICE_ID);

	// Only while Acme is on Pro and has no balance yet, so seeded numbers never overwrite real ones.
	const aiBalance = await db.creditBalance.findFirst({
		where: { organizationId: acme.id, meterKey: "ai_tokens" },
		select: { id: true },
	});
	if (acmeOnPro && !aiBalance) {
		const consumed = DEMO_AI_USAGE.reduce(
			(sum, [, , amount]) => sum + amount,
			0,
		);
		await db.$transaction([
			db.creditBalance.create({
				data: {
					organizationId: acme.id,
					meterKey: "ai_tokens",
					recurringGranted: DEMO_AI_TOKENS_GRANTED,
					recurringConsumed: consumed,
					recurringPeriodEnd: new Date(seedStart + 18 * DAY_MS),
				},
			}),
			db.creditEvent.createMany({
				data: DEMO_AI_USAGE.map(([daysAgo, minutes, amount]) => ({
					organizationId: acme.id,
					meterKey: "ai_tokens",
					amount,
					source: "recurring",
					reason: "ai_chat_message",
					createdAt: new Date(seedStart - daysAgo * DAY_MS - minutes * 60_000),
					metadata: { seed: DEMO_ACTIVITY_MARKER },
				})),
			}),
		]);
	}

	// Checked on its own so older seeded DBs get it on the next run.
	const apiCallsBalance = await db.creditBalance.findFirst({
		where: { organizationId: acme.id, meterKey: "api_calls" },
		select: { id: true },
	});
	if (acmeOnPro && !apiCallsBalance) {
		await db.creditBalance.create({
			data: {
				organizationId: acme.id,
				meterKey: "api_calls",
				recurringGranted: DEMO_API_CALLS_GRANTED,
				recurringConsumed: 0,
				recurringPeriodEnd: new Date(seedStart + 18 * DAY_MS),
			},
		});
	}

	await db.purchase.upsert({
		where: {
			provider_subscriptionId: {
				provider: "creem",
				subscriptionId: "seed_sub_pro_org",
			},
		},
		update: { priceId: proPriceId, productId: proPriceId },
		create: {
			type: "SUBSCRIPTION",
			status: "ACTIVE",
			provider: "creem",
			priceId: proPriceId,
			productId: proPriceId,
			subscriptionId: "seed_sub_pro_org",
			customerId: "seed_customer_acme",
			quantity: 2,
			organizationId: acme.id,
		},
	});

	const existingKeys = await db.apiKey.count({
		where: { userId: admin.id },
	});
	if (existingKeys === 0) {
		const makeKey = () => `futu_sk_${randomBytes(24).toString("base64url")}`;
		const keys = [
			{ name: "Acme CI/CD", org: acme.id, expires: null as Date | null },
			{ name: "Personal CLI", org: null, expires: null as Date | null },
			{
				name: "Expired Webhook Listener",
				org: null,
				expires: new Date(Date.now() - 1000 * 60 * 60 * 24 * 7),
			},
		];
		await db.apiKey.createMany({
			data: await Promise.all(
				keys.map(async (k, index) => {
					const plain = makeKey();
					return {
						key: await sha256(plain),
						prefix: `${plain.slice(0, 12)}...`,
						name: k.name,
						userId: admin.id,
						organizationId: k.org,
						expiresAt: k.expires,
						createdAt: at(20 + index),
					};
				}),
			),
		});
	}

	const existingInvoices = await db.invoice.count({
		where: { organizationId: acme.id },
	});
	if (existingInvoices === 0) {
		const now = Date.now();
		const days = (n: number) => new Date(now - n * 1000 * 60 * 60 * 24);
		await db.invoice.createMany({
			data: [
				{
					organizationId: acme.id,
					userId: admin.id,
					providerInvoiceId: "seed_inv_001",
					url: "https://billing.acme.dev/invoices/001",
					pdfUrl: "https://billing.acme.dev/invoices/001.pdf",
					amount: 49.0,
					currency: INVOICE_CURRENCY,
					status: "paid",
					issuedAt: days(30),
					paidAt: days(29),
				},
				{
					organizationId: acme.id,
					userId: admin.id,
					providerInvoiceId: "seed_inv_002",
					url: "https://billing.acme.dev/invoices/002",
					pdfUrl: "https://billing.acme.dev/invoices/002.pdf",
					amount: 49.0,
					currency: INVOICE_CURRENCY,
					status: "paid",
					issuedAt: days(60),
					paidAt: days(59),
				},
				{
					organizationId: acme.id,
					userId: admin.id,
					providerInvoiceId: "seed_inv_003",
					url: "https://billing.acme.dev/invoices/003",
					amount: 149.0,
					currency: INVOICE_CURRENCY,
					status: "open",
					issuedAt: days(1),
				},
				{
					organizationId: acme.id,
					userId: admin.id,
					providerInvoiceId: "seed_inv_004",
					amount: 49.0,
					currency: INVOICE_CURRENCY,
					status: "void",
					issuedAt: days(45),
				},
			],
		});
	}

	const existingWebhooks = await db.webhook.count({
		where: { organizationId: acme.id },
	});
	if (existingWebhooks === 0) {
		await db.webhook.createMany({
			data: [
				{
					organizationId: acme.id,
					url: "https://hooks.acme.dev/fuutu-billing",
					secret: randomBytes(32).toString("base64url"),
					events: [
						"subscription.created",
						"subscription.updated",
						"invoice.paid",
					],
					isActive: true,
					createdAt: at(30),
				},
				{
					organizationId: acme.id,
					url: "https://legacy.example.com/fuutu-events",
					secret: randomBytes(32).toString("base64url"),
					events: ["user.created"],
					isActive: false,
					createdAt: at(31),
				},
			],
		});
	}

	const existingNotifications = await db.notification.count({
		where: { userId: admin.id },
	});
	if (existingNotifications === 0) {
		const now = Date.now();
		const mins = (n: number) => new Date(now - n * 1000 * 60);
		await db.notification.createMany({
			data: [
				{
					userId: admin.id,
					type: "billing",
					title: "Invoice paid",
					body: "Invoice seed_inv_002 for $49.00 was paid successfully.",
					data: {
						invoiceId: "seed_inv_002",
						amount: 49.0,
						href: "/organizations/acme/settings/billing",
					},
					readAt: mins(120),
					createdAt: mins(180),
				},
				{
					userId: admin.id,
					type: "org",
					title: "New team member",
					body: "Member User accepted the invitation to Acme.",
					data: {
						orgId: acme.id,
						email: "member@fuutu.local",
						href: "/organizations/acme/settings/members",
					},
					readAt: mins(240),
					createdAt: mins(300),
				},
				{
					userId: admin.id,
					type: "system",
					title: "API key expiring soon",
					body: 'The API key "Expired Webhook Listener" expired 7 days ago.',
					data: {
						keyName: "Expired Webhook Listener",
						href: "/settings/api-keys",
					},
					readAt: null,
					createdAt: mins(15),
				},
				{
					userId: admin.id,
					type: "auth",
					title: "New sign-in",
					body: "A new sign-in from 127.0.0.1 was recorded for your account.",
					data: { ip: "127.0.0.1" },
					readAt: null,
					createdAt: mins(5),
				},
			],
		});
	}

	// Last, so app data can reference the kit rows.
	await appSeed({
		db,
		users: { admin, member },
		orgs: { acme },
		now: seedStart,
	});

	console.log("✓ Seed complete.");
	console.log("  admin@fuutu.local / DevPassword!2345");
	console.log("  member@fuutu.local / DevPassword!2345");
}

main()
	.catch((err) => {
		console.error(err);
		process.exit(1);
	})
	.finally(async () => {
		await db.$disconnect();
	});
