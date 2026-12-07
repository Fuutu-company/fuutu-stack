import type { Locale } from "@fuutu/i18n";
import {
	renderTemplate,
	type TemplateName,
	type TemplatePayloads,
} from "@fuutu/mail/templates";

// Realistic but obviously fake (no live URLs), so previews cannot be mistaken for real mail.
export const fixtures: { [K in TemplateName]: TemplatePayloads[K] } = {
	"password-reset": {
		name: "Ada",
		resetUrl: "https://example.test/auth/reset-password?token=preview-token",
	},
	"magic-link": {
		name: "Ada",
		magicLinkUrl: "https://example.test/auth/magic?token=preview-token",
	},
	"email-verification": {
		name: "Ada",
		verificationUrl: "https://example.test/auth/verify?token=preview-token",
	},
	"organization-invitation": {
		organizationName: "Acme Inc.",
		inviteUrl: "https://example.test/auth/accept-invitation?id=preview",
		inviterName: "Acme Admin",
	},
	"new-user": {
		name: "Ada",
		appUrl: "https://example.test/dashboard",
	},
	"email-change-verification": {
		name: "Ada",
		verificationUrl:
			"https://example.test/auth/verify-email-change?token=preview-token",
		newEmail: "ada.new@example.test",
	},
	"email-changed": {
		name: "Ada",
		newEmail: "ada.new@example.test",
	},
	notification: {
		name: "Ada",
		title: "Subscription reminder",
		body: "Your trial subscription is ending soon.",
		appUrl: "https://example.test/dashboard",
	},
};

export const TEMPLATES: TemplateName[] = [
	"new-user",
	"email-verification",
	"email-change-verification",
	"email-changed",
	"magic-link",
	"password-reset",
	"organization-invitation",
	"notification",
];

export const LOCALES = ["en", "de"] as const;

export function renderFixture<T extends TemplateName>(name: T, locale: Locale) {
	return renderTemplate(name, { ...fixtures[name], locale });
}
