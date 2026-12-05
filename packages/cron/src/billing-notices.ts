/**
 * Manual billing notices — the in-app messages an owner gets when a
 * system admin changes their billing by hand (`paymentsConfig.manualBilling`),
 * plus the reminder before a timed manual plan ends.
 *
 * Sent by the API layer after a successful admin mutation and by the
 * subscription reminder job. Channels: `manualBilling.notificationChannels`
 * (default in-app only). Recipients: the user, or the organization's
 * owners and admins. Never throws — a notice is not worth failing the
 * change it reports.
 */

import {
	getBillingNoticeRecipients,
	isUniqueViolation,
	notificationExists,
	type PurchaseOwner,
} from "@fuutu/db";
import { getMessagesForLocale } from "@fuutu/i18n";
import { i18nConfig } from "@fuutu/i18n/config";
import { createLogger } from "@fuutu/logs";
import { resolveNotificationProvider } from "@fuutu/notifications";
import { paymentsConfig } from "@fuutu/payments/config";

const log = createLogger({ scope: "cron:billing-notices" });

export type ManualBillingNotice =
	| { kind: "planAssigned"; planId: string; endsAt: Date | null }
	| { kind: "planChanged"; planId: string; endsAt: Date | null }
	| { kind: "planRemoved"; planId: string }
	| { kind: "planEndingSoon"; planId: string; endsAt: Date }
	| { kind: "creditsGranted"; meterKey: string; amount: number }
	| { kind: "creditsRevoked"; meterKey: string; amount: number };

type NoticeTexts = Record<
	ManualBillingNotice["kind"] | "unlimited",
	{ title: string; body: string } | string
>;

/** Replace `{name}` placeholders (simple ICU arguments, no plurals). */
function fill(template: string, params: Record<string, string>): string {
	return template.replace(/\{(\w+)\}/g, (match, key: string) =>
		key in params ? (params[key] ?? match) : match,
	);
}

async function render(
	notice: ManualBillingNotice,
	locale: string,
): Promise<{ title: string; body: string }> {
	// The SaaS bundle: common payments texts plus the meter names.
	const messages = (await getMessagesForLocale(locale, "saas")) as unknown as {
		payments: {
			plans?: Record<string, { name?: string }>;
			manualBilling: { notices: NoticeTexts };
		};
		credits?: { meters?: Record<string, string> };
	};
	const payments = messages.payments;
	const texts = payments.manualBilling.notices;
	const text = texts[notice.kind] as { title: string; body: string };
	const date = (d: Date | null) =>
		d
			? d.toLocaleDateString(locale, { dateStyle: "medium", timeZone: "UTC" })
			: (texts.unlimited as string);
	const params: Record<string, string> = {};
	if ("planId" in notice) {
		params.plan = payments.plans?.[notice.planId]?.name ?? notice.planId;
	}
	if ("endsAt" in notice) params.date = date(notice.endsAt);
	if ("meterKey" in notice) {
		params.meter =
			messages.credits?.meters?.[notice.meterKey] ?? notice.meterKey;
		params.amount = notice.amount.toLocaleString(locale);
	}
	return { title: fill(text.title, params), body: fill(text.body, params) };
}

/**
 * Notify the owner's recipients. `id` makes a notice idempotent per
 * recipient (`<id>-<userId>`): a repeat finds the row and is skipped.
 */
export async function sendManualBillingNotice(
	owner: PurchaseOwner,
	notice: ManualBillingNotice,
	options: { id?: string } = {},
): Promise<{ sent: number; errors: string[] }> {
	const errors: string[] = [];
	let sent = 0;
	try {
		const recipients = await getBillingNoticeRecipients(owner);
		const provider = resolveNotificationProvider();
		for (const recipient of recipients) {
			const locale = recipient.locale ?? i18nConfig.defaultLocale;
			const id = options.id ? `${options.id}-${recipient.userId}` : undefined;
			// Checked first: an email channel would otherwise repeat a notice
			// whose in-app row already exists.
			if (id && (await notificationExists(id))) continue;
			try {
				const { title, body } = await render(notice, locale);
				await provider.notify(
					recipient.userId,
					"billing",
					title,
					body,
					{ notice: notice.kind },
					{
						...(id && { id }),
						channels: paymentsConfig.manualBilling.notificationChannels,
					},
				);
				sent++;
			} catch (err) {
				const failures = err instanceof AggregateError ? err.errors : [err];
				// A repeat of an idempotent notice: already delivered.
				if (options.id && failures.every(isUniqueViolation)) continue;
				errors.push(err instanceof Error ? err.message : String(err));
			}
		}
	} catch (err) {
		errors.push(err instanceof Error ? err.message : String(err));
	}
	if (errors.length > 0) {
		log.warn("manual billing notice not fully delivered", {
			kind: notice.kind,
			errors,
		});
	}
	return { sent, errors };
}
