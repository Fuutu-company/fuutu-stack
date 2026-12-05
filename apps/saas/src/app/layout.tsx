import "./globals.css";
import { ConsentBanner } from "@fuutu/analytics/consent";
import { AnalyticsScript } from "@fuutu/analytics/script";
import { config, KIT_GENERATOR_META } from "@fuutu/config";
import type { Locale } from "@fuutu/i18n";
import { getDirection } from "@fuutu/i18n";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import type { PropsWithChildren } from "react";
import { getLegalLinks } from "@/lib/legal-links";
import { AppToaster } from "@/modules/shared/components/app-toaster";
import { Providers } from "@/modules/shared/providers";
import { fontVariables } from "./fonts";

export const metadata = {
	// Embeds `<meta name="generator" content="Fuutu-Stack x.y.z" />` in
	// every server-rendered HTML response. Together with the `X-Framework`
	// header (Hono + next.config + proxy) this gives the Fuutu compliance
	// crawler a fingerprint signature that survives header-stripping
	// reverse proxies. Removing this is a license violation
	// (LICENSE.md §6(5), §7).
	generator: KIT_GENERATOR_META,
	title: {
		default: config.app.name,
		template: `%s — ${config.app.name}`,
	},
	icons: {
		icon: [
			{ url: "/favicon/favicon.svg", type: "image/svg+xml" },
			{ url: "/favicon/favicon-96x96.png", sizes: "96x96", type: "image/png" },
		],
		apple: "/favicon/apple-touch-icon.png",
	},
};

export default async function RootLayout({ children }: PropsWithChildren) {
	const locale = (await getLocale()) as Locale;
	const direction = getDirection(locale);
	const messages = await getMessages();
	const legal = getLegalLinks(locale);

	return (
		<html
			lang={locale}
			dir={direction}
			className={fontVariables}
			suppressHydrationWarning
		>
			<body className="antialiased">
				<NextIntlClientProvider locale={locale} messages={messages}>
					<Providers>
						{children}
						<ConsentBanner privacyHref={legal?.privacy} />
						<AnalyticsScript />
						<AppToaster />
					</Providers>
				</NextIntlClientProvider>
			</body>
		</html>
	);
}
