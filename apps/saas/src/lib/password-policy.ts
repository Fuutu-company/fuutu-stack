"use client";

import type { PasswordPolicyError } from "@fuutu/auth/validate-password";
import { useTranslations } from "next-intl";

export function usePasswordPolicyTranslator() {
	const t = useTranslations("auth.passwordPolicy");
	return (err: PasswordPolicyError): string => {
		if (err.kind === "tooShort") return t("tooShort", { min: err.min });
		return t(err.kind);
	};
}
