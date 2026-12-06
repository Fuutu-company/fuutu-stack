"use client";

import type { Locale } from "@fuutu/i18n";
import { getDirection } from "@fuutu/i18n/locale-utils";
import { useLocale } from "next-intl";
import { useEffect } from "react";

/**
 * Keeps `<html lang>` and `dir` on the active locale. The root layout sets
 * them on the server only; a client-side locale switch (the locale switcher
 * replaces the route under the new prefix) keeps the root layout, so without
 * this the document announced the previous language until a full reload.
 */
export function HtmlLocaleSync() {
	const locale = useLocale() as Locale;

	useEffect(() => {
		const root = document.documentElement;
		root.lang = locale;
		root.dir = getDirection(locale);
	}, [locale]);

	return null;
}
