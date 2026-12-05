import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "../../prisma/client";
import {
	consumeCreditsTx,
	grantTopUpCreditsTx,
	revokeCreditPackageForPurchaseTx,
	revokeManualCreditPackageTx,
} from "../../prisma/queries/credit-balance";
import { createPurchase } from "../../prisma/queries/purchase";

// process.env.RUN_DB_TESTS is a deliberate test-flag exception to the
// no-process.env rule.
describe.skipIf(!process.env.RUN_DB_TESTS)(
	"credit package revoke vs. concurrent consumes (integration)",
	() => {
		const runId = randomUUID();
		const meterKey = `it_race_${runId}`;
		let userId: string;

		beforeEach(async () => {
			userId = (
				await db.user.create({
					data: {
						id: `it_user_${runId}_${randomUUID()}`,
						name: "Race",
						email: `it-${randomUUID()}@example.com`,
					},
				})
			).id;
		});

		afterEach(async () => {
			await db.creditEvent.deleteMany({ where: { meterKey } });
			await db.creditPackage.deleteMany({ where: { meterKey } });
			await db.creditBalance.deleteMany({ where: { meterKey } });
			await db.purchase.deleteMany({ where: { userId } });
			await db.user.deleteMany({ where: { id: userId } });
		});

		const spend = () =>
			consumeCreditsTx({
				userId,
				meterKey,
				amount: 10,
				reason: "it",
				allowOverage: false,
			}).catch(() => ({ ok: false as const }));

		// Regression: the revoke read the package before expiring it, so a
		// consume committing in between was counted as revoked too, and the
		// debit did not re-check the expiry.
		it("revoked + consumed never exceeds the package, and nothing is spent after the revoke", async () => {
			for (let round = 0; round < 5; round++) {
				const purchase = await createPurchase({
					type: "ONE_TIME",
					status: "ACTIVE",
					provider: "creem",
					priceId: `price_${randomUUID()}`,
					productId: null,
					userId,
				});
				await grantTopUpCreditsTx({
					userId,
					meterKey,
					amount: 200,
					purchaseId: purchase.id,
				});
				const pkgId = (
					await db.creditPackage.findFirstOrThrow({
						where: { purchaseId: purchase.id },
					})
				).id;

				await Promise.all([
					...Array.from({ length: 8 }, spend),
					revokeCreditPackageForPurchaseTx(purchase.id, "payment_reversed"),
					...Array.from({ length: 8 }, spend),
				]);

				const pkg = await db.creditPackage.findUniqueOrThrow({
					where: { id: pkgId },
				});
				const revoked = await db.creditEvent.aggregate({
					where: { packageId: pkgId, source: "reset" },
					_sum: { amount: true },
				});
				// What was revoked is exactly what was left when it was revoked.
				expect(pkg.consumed + (revoked._sum.amount ?? 0)).toBe(200);
				// No consume after the revoke.
				expect((await spend()).ok).toBe(false);
				await db.creditEvent.deleteMany({ where: { meterKey } });
				await db.creditPackage.deleteMany({ where: { meterKey } });
			}
		});

		// Regression: the manual revoke read the package before claiming it,
		// so consumes committing in between were counted as revoked too.
		it("manual revoke takes back exactly what was left under concurrent consumes", async () => {
			for (let round = 0; round < 5; round++) {
				const pkgId = await grantTopUpCreditsTx({
					userId,
					meterKey,
					amount: 200,
					reason: "manual_grant",
					category: "support",
				});
				const revoke = revokeManualCreditPackageTx({
					packageId: pkgId ?? "",
					reason: "manual_revoke",
				});
				const [, result] = await Promise.all([
					Promise.all(Array.from({ length: 8 }, spend)),
					revoke,
					Promise.all(Array.from({ length: 8 }, spend)),
				]);

				const pkg = await db.creditPackage.findUniqueOrThrow({
					where: { id: pkgId ?? "" },
				});
				expect(result?.revoked).toBe(200 - pkg.consumed);
				const revoked = await db.creditEvent.aggregate({
					where: { packageId: pkgId ?? "", source: "reset" },
					_sum: { amount: true },
				});
				expect(pkg.consumed + (revoked._sum.amount ?? 0)).toBe(200);
				expect((await spend()).ok).toBe(false);
				await db.creditEvent.deleteMany({ where: { meterKey } });
				await db.creditPackage.deleteMany({ where: { meterKey } });
			}
		});

		it("a revoked package is never spent, whatever its expiry says", async () => {
			const pkgId = await grantTopUpCreditsTx({
				userId,
				meterKey,
				amount: 200,
				reason: "manual_grant",
				category: "support",
				expiresAt: new Date(Date.now() + 60 * 60 * 1000),
			});
			await db.creditPackage.update({
				where: { id: pkgId ?? "" },
				data: { revokedAt: new Date() },
			});
			expect((await spend()).ok).toBe(false);
			const pkg = await db.creditPackage.findUniqueOrThrow({
				where: { id: pkgId ?? "" },
			});
			expect(pkg.consumed).toBe(0);
		});
	},
);
