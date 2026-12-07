import type { EmailProvider } from "../types";

/** Skeleton for self-hosted SMTP. Not a dep yet: its CommonJS tree would land in every bundle. */
export const nodemailerProvider: EmailProvider = {
	name: "nodemailer",
	async send() {
		throw new Error(
			"[mail:nodemailer] provider skeleton — add `nodemailer` dep + SMTP_* env vars before selecting.",
		);
	},
};
