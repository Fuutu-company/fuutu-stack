import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { API_KEY_DEFAULT_SCOPES } from "../../../packages/api/src/api-key-scopes";
import {
	PLAN_IDS,
	PLANS,
	type Plan,
} from "../../../packages/payments/src/config";

// Specs derive plans and copy from the app's catalog, so an app that replaces them keeps the specs meaningful.

type Messages = Record<string, unknown>;

function enMessages(file: string): Messages {
	return JSON.parse(
		readFileSync(
			resolve(__dirname, `../../../packages/i18n/translations/en/${file}`),
			"utf-8",
		),
	);
}

function messageAt(messages: Messages, path: string): string {
	const value = path
		.split(".")
		.reduce<unknown>(
			(node, key) =>
				node && typeof node === "object" ? (node as Messages)[key] : undefined,
			messages,
		);
	if (typeof value !== "string") throw new Error(`missing message ${path}`);
	return value;
}

/** Resolves the ICU subset kit copy uses (`{name}`, `{n, plural, …}`). */
export function formatMessage(
	message: string,
	values: Record<string, string | number>,
): string {
	return message
		.replace(
			/\{(\w+), plural,((?:\s*[=\w]+\s*\{[^{}]*\})+)\s*\}/g,
			(_, name: string, branches: string) => {
				const n = Number(values[name]);
				const forms = new Map(
					[...branches.matchAll(/([=\w]+)\s*\{([^{}]*)\}/g)].map((m) => [
						m[1] ?? "",
						m[2] ?? "",
					]),
				);
				const form =
					forms.get(`=${n}`) ??
					forms.get(new Intl.PluralRules("en").select(n)) ??
					forms.get("other") ??
					"";
				return form.replace(/#/g, String(n));
			},
		)
		.replace(/\{(\w+)\}/g, (raw, name: string) =>
			name in values ? String(values[name]) : raw,
		);
}

/** The plan an in-app upgrade CTA checks out: first SaaS-visible paid plan. */
export const upgradePlanId = (() => {
	const id = PLAN_IDS.find((planId) => {
		const plan: Plan = PLANS[planId];
		return (
			plan.showInSaas &&
			(plan.billingType === "subscription" ||
				plan.billingType === "one_time") &&
			!plan.saasCtaDisabled
		);
	});
	if (!id) throw new Error("no checkoutable SaaS plan in PLANS");
	return id;
})();

export function planCtaLabel(planId: string): string {
	return messageAt(
		enMessages("common/payments.json"),
		`payments.plans.${planId}.ctaLabel`,
	);
}

export const saasPlanCtaLabels: readonly string[] = PLAN_IDS.filter(
	(planId) => (PLANS[planId] as Plan).showInSaas,
).map(planCtaLabel);

export const defaultApiKeyScopes: readonly string[] = API_KEY_DEFAULT_SCOPES;

export function apiKeyScopeLabel(scope: string): string {
	return messageAt(enMessages("saas/api-keys.json"), `apiKeys.scopes.${scope}`);
}

export function enCopy(file: string, path: string): string {
	return messageAt(enMessages(file), path);
}

/** Rich-text tags dropped, every `{param}` matching any text. */
export function messagePattern(file: string, path: string): RegExp {
	const text = messageAt(enMessages(file), path).replace(/<\/?\w+>/g, "");
	const parts = text
		.split(/\{\w+\}/)
		.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
	return new RegExp(parts.join(".+"));
}

export function apiKeysCopy(key: string): string {
	return messageAt(enMessages("saas/api-keys.json"), `apiKeys.${key}`);
}

export function orgSettingsCopy(
	key: string,
	values: Record<string, string | number> = {},
): string {
	return formatMessage(
		messageAt(
			enMessages("saas/organizations.json"),
			`organizations.settings.${key}`,
		),
		values,
	);
}
