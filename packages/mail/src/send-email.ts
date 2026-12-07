import { resolveFromAddress, resolveProvider } from "./resolve";
import { renderTemplate } from "./templates";
import type { TemplateName, TemplatePayloads } from "./types";

// Header-injection guard: CR/LF must never reach provider headers.
const stripLineBreaks = (value: string) => value.replace(/[\r\n]/g, "");

export interface SendEmailOptions<T extends TemplateName> {
	to: string;
	template: T;
	data: TemplatePayloads[T];
	/** Overrides the template's subject. */
	subject?: string;
	replyTo?: string;
	/** Default: config/env From address. */
	from?: string;
}

/** Resolves the provider per call, so `EMAIL_PROVIDER` can change at runtime (tests). */
export async function sendEmail<T extends TemplateName>(
	options: SendEmailOptions<T>,
): Promise<void> {
	const provider = resolveProvider();
	const rendered = renderTemplate(options.template, options.data);

	await provider.send({
		from: stripLineBreaks(options.from ?? resolveFromAddress()),
		to: stripLineBreaks(options.to),
		subject: (options.subject ?? rendered.subject).replace(/[\r\n]+/g, " "),
		html: rendered.html,
		text: rendered.text,
		replyTo: options.replyTo && stripLineBreaks(options.replyTo),
	});
}
