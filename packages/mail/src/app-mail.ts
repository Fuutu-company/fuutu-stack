import type { AppMail } from "./types";

/**
 * App-owned: extensions for the transactional emails (contract `AppMail`).
 * `legalFooter`: company details under every email, a string, lines or a
 * function of the locale. Docs: email/send-email
 */
export const appMail: AppMail = {};
