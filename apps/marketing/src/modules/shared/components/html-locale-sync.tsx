"use client";

import type { Locale } from "@fuutu/i18n";
import { getDirection } from "@fuutu/i18n/locale-utils";
import { useLocale } from "next-intl";
import { useEffect } from "react";

/** The root layout sets `<html lang>` on the server only and survives client-side locale switches. */
export function HtmlLocaleSync() {
	const locale = useLocale() as Locale;

	useEffect(() => {
		const root = document.documentElement;
		root.lang = locale;
		root.dir = getDirection(locale);
	}, [locale]);

	return null;
}
