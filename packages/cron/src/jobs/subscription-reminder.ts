import {
	getSubscriptionsEndingBetween,
	getTrialingSubscriptions,
	isUniqueViolation,
	notificationExists,
} from "@fuutu/db";
import { getMessagesForLocale } from "@fuutu/i18n";
import { i18nConfig } from "@fuutu/i18n/config";
import { createLogger } from "@fuutu/logs";
import { resolveNotificationProvider } from "@fuutu/notifications";
import {
	MANUAL_PROVIDER_ID,
	paymentsConfig,
	planIdOfManualPrice,
} from "@fuutu/payments/config";
import { sendManualBillingNotice } from "../billing-notices";
import { cronConfig } from "../config";
import type { CronJob, CronJobResult } from "../types";

const log = createLogger({ scope: "cron:subscription-reminder" });

type TrialingPurchase = Awaited<
	ReturnType<typeof getTrialingSubscriptions>
>[number];

type ReminderRecipient = { userId: string; locale: string | null };

/** Days; matches the "ending soon" promise of the message copy. */
const TRIAL_REMINDER_WINDOW_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Deterministic id (also the primary key): one reminder per purchase, recipient and day. */
const buildReminderNotificationId = (
	purchaseId: string,
	userId: string,
	date: Date,
): string => {
	const yyyy = date.getUTCFullYear();
	const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
	const dd = String(date.getUTCDate()).padStart(2, "0");
	return `${purchaseId}-${userId}-${yyyy}-${mm}-${dd}`;
};

/** Exact match on the comma-separated role string; a substring check would match "co-owner". */
const isOrgOwner = (role: string): boolean =>
	role
		.split(",")
		.map((part) => part.trim())
		.includes("owner");

/** User-owned: that user. Org-owned: every member with the "owner" role. */
const resolveReminderRecipients = (
	purchase: TrialingPurchase,
): ReminderRecipient[] => {
	if (purchase.userId) {
		return [{ userId: purchase.userId, locale: purchase.user?.locale ?? null }];
	}
	return (purchase.organization?.members ?? [])
		.filter((member) => isOrgOwner(member.role))
		.map((member) => ({
			userId: member.user.id,
			locale: member.user.locale,
		}));
};

/** Inner channel failures of a provider AggregateError. */
const errorMessage = (err: unknown): string => {
	if (err instanceof AggregateError) {
		const inner = err.errors
			.map((e) => (e instanceof Error ? e.message : String(e)))
			.join("; ");
		return inner || err.message;
	}
	return err instanceof Error ? err.message : String(err);
};

// Only unique violations on our id mean a lost race; our own partial send must still count as an error.
const isLostRaceError = (err: unknown): boolean => {
	const failures = err instanceof AggregateError ? err.errors : [err];
	return failures.length > 0 && failures.every(isUniqueViolation);
};

/** Remind owners of a timed manual plan `reminderDays` before each end date. */
async function remindManualPlansEnding(
	now: Date,
	errors: string[],
): Promise<number> {
	const { enabled, reminderDays } = paymentsConfig.manualBilling;
	if (!enabled) return 0;
	const ending = await getSubscriptionsEndingBetween({
		provider: MANUAL_PROVIDER_ID,
		from: now,
		until: new Date(now.getTime() + reminderDays * DAY_MS),
	});
	let sent = 0;
	for (const purchase of ending) {
		const planId = planIdOfManualPrice(purchase.priceId);
		const endsAt = purchase.currentPeriodEnd;
		if (!planId || !endsAt) continue;
		const owner = purchase.organizationId
			? { organizationId: purchase.organizationId }
			: purchase.userId
				? { userId: purchase.userId }
				: null;
		if (!owner) continue;
		const result = await sendManualBillingNotice(
			owner,
			{ kind: "planEndingSoon", planId, endsAt },
			{ id: `${purchase.id}-ends-${endsAt.toISOString().slice(0, 10)}` },
		);
		sent += result.sent;
		errors.push(...result.errors.map((e) => `purchase ${purchase.id}: ${e}`));
	}
	return sent;
}

/** Trials ending soon; a lost insert race on the deterministic id counts as "already sent". */
export const subscriptionReminderJob: CronJob = {
	name: "subscription-reminder",
	schedule: "0 9 * * *",
	get enabled() {
		return cronConfig.jobs.subscriptionReminder;
	},
	async run(): Promise<CronJobResult> {
		const errors: string[] = [];

		try {
			const now = new Date();
			const windowEnd = new Date(
				now.getTime() + TRIAL_REMINDER_WINDOW_DAYS * DAY_MS,
			);
			const trialing = await getTrialingSubscriptions(now, windowEnd);

			const provider = resolveNotificationProvider();
			let processed = 0;

			for (const purchase of trialing) {
				const recipients = resolveReminderRecipients(purchase);
				if (recipients.length === 0 && purchase.organizationId) {
					log.warn("org-owned purchase has no owner members", {
						purchaseId: purchase.id,
						organizationId: purchase.organizationId,
					});
				}

				for (const recipient of recipients) {
					const notificationId = buildReminderNotificationId(
						purchase.id,
						recipient.userId,
						now,
					);
					if (await notificationExists(notificationId)) continue;

					const locale = recipient.locale ?? i18nConfig.defaultLocale;
					const messages = await getMessagesForLocale(locale);
					const title = messages.cron.subscriptionReminder.title;
					const body = messages.cron.subscriptionReminder.body;

					try {
						await provider.notify(
							recipient.userId,
							"billing",
							title,
							body,
							{
								subscriptionId: purchase.subscriptionId,
							},
							{ id: notificationId },
						);
						processed++;
					} catch (err) {
						if (isLostRaceError(err)) continue;
						errors.push(
							`purchase ${purchase.id} user ${recipient.userId}: ${errorMessage(err)}`,
						);
					}
				}
			}

			processed += await remindManualPlansEnding(now, errors);

			return { success: errors.length === 0, processed, errors };
		} catch (err) {
			errors.push(err instanceof Error ? err.message : String(err));
			return { success: false, processed: 0, errors };
		}
	},
};
