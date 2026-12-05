import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "../../prisma/client";
import {
	consumeCreditsTx,
	getCreditPackageLabels,
	grantTopUpCreditsTx,
	listManualCreditPackages,
	revokeManualCreditPackageTx,
} from "../../prisma/queries/credit-balance";

// process.env.RUN_DB_TESTS is a deliberate test-flag exception to the
// no-process.env rule.
describe.skipIf(!process.env.RUN_DB_TESTS)(
	"manual credit grants (integration)",
	() => {
		const runId = randomUUID();
		const meterKey = `it_manual_${runId}`;
		let userId: string;

		beforeEach(async () => {
			userId = (
				await db.user.create({
					data: {
						id: `it_user_${runId}_${randomUUID()}`,
						name: "Grant",
						email: `it-${randomUUID()}@example.com`,
					},
				})
			).id;
		});

		afterEach(async () => {
			await db.creditEvent.deleteMany({ where: { meterKey } });
			await db.creditPackage.deleteMany({ where: { meterKey } });
			await db.creditBalance.deleteMany({ where: { meterKey } });
			await db.user.deleteMany({ where: { id: userId } });
		});

		const grant = (amount: number, extra: Record<string, unknown> = {}) =>
			grantTopUpCreditsTx({
				userId,
				meterKey,
				amount,
				reason: "manual_grant",
				category: "support",
				customerNote: "Sorry",
				metadata: { grantedById: "admin-1" },
				...extra,
			});

		const spend = (amount: number) =>
			consumeCreditsTx({
				userId,
				meterKey,
				amount,
				reason: "it",
				allowOverage: false,
			});

		it("revoke takes back only the unused rest; spent credits stay spent", async () => {
			const packageId = await grant(1_000);
			expect(packageId).toBeTruthy();
			expect((await spend(400)).ok).toBe(true);

			const result = await revokeManualCreditPackageTx({
				packageId: packageId ?? "",
				reason: "manual_revoke",
			});
			expect(result).toMatchObject({ revoked: 600, meterKey });

			// Nothing left to spend, and a second revoke is a no-op.
			expect((await spend(1)).ok).toBe(false);
			expect(
				await revokeManualCreditPackageTx({
					packageId: packageId ?? "",
					reason: "manual_revoke",
				}),
			).toBeNull();

			const pkg = await db.creditPackage.findUnique({
				where: { id: packageId ?? "" },
			});
			expect(pkg?.consumed).toBe(400);
			expect(pkg?.revokedAt).not.toBeNull();
			const events = await db.creditEvent.findMany({
				where: { packageId: packageId ?? "" },
				orderBy: { createdAt: "asc" },
			});
			expect(events.map((e) => [e.source, e.amount])).toEqual([
				["admin_grant", 1_000],
				["topup", 400],
				["reset", 600],
			]);
			expect(events[0]?.metadata).toEqual({ grantedById: "admin-1" });
		});

		it("a purchased top-up is never revocable as a manual grant", async () => {
			const packageId = await grant(500, { category: null, reason: undefined });
			expect(
				await revokeManualCreditPackageTx({
					packageId: packageId ?? "",
					reason: "manual_revoke",
				}),
			).toBeNull();
			expect((await spend(500)).ok).toBe(true);
		});

		it("reads the history labels of grants — nothing for unknown ids", async () => {
			const packageId = await grant(100);
			expect(await getCreditPackageLabels([])).toEqual([]);
			expect(
				await getCreditPackageLabels([packageId ?? "", "missing"]),
			).toEqual([
				{ id: packageId, category: "support", customerNote: "Sorry" },
			]);
		});

		it("lists only manual grants, with their note", async () => {
			await grant(100);
			await grant(200, { category: null, reason: undefined });
			const list = await listManualCreditPackages({ userId });
			expect(list).toHaveLength(1);
			expect(list[0]).toMatchObject({
				amount: 100,
				category: "support",
				customerNote: "Sorry",
			});
		});
	},
);
