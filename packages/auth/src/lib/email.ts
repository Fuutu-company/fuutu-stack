// Thin wrapper over @fuutu/mail so the Better Auth config does not change when providers are swapped.
import {
	sendEmail as send,
	type TemplateName,
	type TemplatePayloads,
} from "@fuutu/mail";

interface EmailOptions<T extends TemplateName> {
	to: string;
	subject?: string;
	template: T;
	data: TemplatePayloads[T];
}

export async function sendEmail<T extends TemplateName>({
	to,
	subject,
	template,
	data,
}: EmailOptions<T>): Promise<void> {
	await send({ to, subject, template, data });
}
