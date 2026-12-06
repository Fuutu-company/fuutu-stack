import { isReasonValid } from "./user-detail/action-dialog";

/** Whom an erasure request names (`admin.auditLogs.erase` input). */
export type ErasureSubject = { email?: string; userId?: string };

export type ErasureDraft = { email: string; userId: string; reason: string };

// What `z.string().email()` accepts in practice: one @, a dot in the domain.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The typed email is set but not an address. */
export function isEmailInvalid(email: string): boolean {
	const value = email.trim();
	return value !== "" && !EMAIL_PATTERN.test(value);
}

/**
 * The subject of a draft — trimmed, empty fields left out — or `null`
 * while it names nobody or the email is not an address.
 */
export function erasureSubject(draft: ErasureDraft): ErasureSubject | null {
	if (isEmailInvalid(draft.email)) return null;
	const email = draft.email.trim();
	const userId = draft.userId.trim();
	if (!email && !userId) return null;
	return {
		...(email ? { email } : {}),
		...(userId ? { userId } : {}),
	};
}

/** The form step may ask for the preview: a subject and a reason. */
export function canPreviewErasure(draft: ErasureDraft): boolean {
	return erasureSubject(draft) !== null && isReasonValid(draft.reason);
}
