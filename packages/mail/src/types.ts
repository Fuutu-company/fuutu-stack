export interface EmailMessage {
	from: string;
	to: string;
	subject: string;
	html: string;
	text: string;
	replyTo?: string;
}

/** `Email*` names are public API since v1.0.0; renaming needs a major version. */
export interface EmailProvider {
	readonly name: string;
	send(message: EmailMessage): Promise<void>;
}

/** Base payload fields every template accepts for i18n selection. */
interface BasePayload {
	/** Default en; unknown tags fall back through the i18n chain. */
	locale?: string;
}

export interface TemplatePayloads {
	"password-reset": BasePayload & {
		name?: string;
		resetUrl: string;
	};
	"magic-link": BasePayload & {
		name?: string;
		magicLinkUrl: string;
	};
	"email-verification": BasePayload & {
		name?: string;
		verificationUrl: string;
	};
	"organization-invitation": BasePayload & {
		organizationName: string;
		inviteUrl: string;
		inviterName?: string;
	};
	"new-user": BasePayload & {
		name?: string;
		appUrl: string;
	};
	"email-change-verification": BasePayload & {
		name?: string;
		verificationUrl: string;
		newEmail: string;
	};
	"email-changed": BasePayload & {
		name?: string;
		newEmail: string;
	};
	notification: BasePayload & {
		name?: string;
		title: string;
		body: string;
		appUrl?: string;
	};
}

export type TemplateName = keyof TemplatePayloads;

export interface RenderedTemplate {
	subject: string;
	html: string;
	text: string;
}

export type TemplateRenderer<T extends TemplateName> = (
	data: TemplatePayloads[T],
) => RenderedTemplate;

/** Only plunk is implemented; the rest are skeletons matching `EMAIL_PROVIDER`. */
export type ProviderName =
	| "console"
	| "noop"
	| "plunk"
	| "resend"
	| "nodemailer"
	| "postmark"
	| "mailgun";

/** Footer lines: one string = one line, a list = one line each. */
export type MailLegalFooter = string | readonly string[];

/** App-owned mail extensions — fill them in `src/app-mail.ts`. */
export interface AppMail {
	/**
	 * Company details under every email (e.g. what § 35a GmbHG requires). A function
	 * gets the recipient locale. Unset or blank: no footer.
	 */
	legalFooter?: MailLegalFooter | ((locale: string) => MailLegalFooter);
}
