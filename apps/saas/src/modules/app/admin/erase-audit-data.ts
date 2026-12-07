import { isReasonValid } from "./user-detail/action-dialog";

export type ErasureSubject = { email?: string; userId?: string };

export type ErasureDraft = { email: string; userId: string; reason: string };

// What `z.string().email()` accepts in practice.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isEmailInvalid(email: string): boolean {
	const value = email.trim();
	return value !== "" && !EMAIL_PATTERN.test(value);
}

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

export function canPreviewErasure(draft: ErasureDraft): boolean {
	return erasureSubject(draft) !== null && isReasonValid(draft.reason);
}
