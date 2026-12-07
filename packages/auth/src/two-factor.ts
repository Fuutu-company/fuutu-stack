import { getSafeRedirect } from "./redirect";

export const TWO_FACTOR_PATH = "/auth/two-factor";

export type TwoFactorErrorKey = "invalidCode" | "expired" | "locked" | "failed";

/** The base32 setup key from an `otpauth://` URI, for manual entry. */
export function getTotpSecret(totpURI: string): string | null {
	try {
		return new URL(totpURI).searchParams.get("secret");
	} catch {
		return null;
	}
}

/** A credential sign-in was accepted but the session waits for the second factor. */
export function isTwoFactorRedirect(data: unknown): boolean {
	return (
		typeof data === "object" &&
		data !== null &&
		"twoFactorRedirect" in data &&
		data.twoFactorRedirect === true
	);
}

export function getTwoFactorPath(
	redirectTo: string | null | undefined,
): string {
	return `${TWO_FACTOR_PATH}?redirect=${encodeURIComponent(getSafeRedirect(redirectTo))}`;
}

export function getTwoFactorErrorKey(
	code: string | undefined,
): TwoFactorErrorKey {
	switch (code) {
		case "INVALID_CODE":
		case "INVALID_BACKUP_CODE":
			return "invalidCode";
		case "INVALID_TWO_FACTOR_COOKIE":
		case "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE":
			return "expired";
		case "ACCOUNT_TEMPORARILY_LOCKED":
			return "locked";
		default:
			return "failed";
	}
}

/** `auth.error.hints.*` key for an error code, or null for the generic text. */
export function getAuthErrorHintKey(code: string): "twoFactorRequired" | null {
	return code === "TWO_FACTOR_REQUIRED" ? "twoFactorRequired" : null;
}
