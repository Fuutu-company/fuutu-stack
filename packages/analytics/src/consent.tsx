"use client";

import { Button } from "@fuutu/ui";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useRef,
	useState,
} from "react";
import { analyticsConfig } from "./config";
import {
	type ConsentCookieValue,
	readConsentCookie,
	writeConsentCookie,
} from "./consent-cookie";
import {
	type ConsentBannerMode,
	consentBannerMode,
	consentBannerVisible,
	consentDecisionNeeded,
} from "./index";

export { readConsentCookie } from "./consent-cookie";

type ConsentStatus = "unknown" | ConsentCookieValue;

interface ConsentContextValue {
	status: ConsentStatus;
	/** `"consent"` (Accept / Decline) or `"notice"` (OK / Opt out). */
	mode: ConsentBannerMode;
	/** False until the client read the cookie; avoids a banner flash on reload. */
	hydrated: boolean;
	open: boolean;
	grant: () => void;
	deny: () => void;
	/** Notice OK: tracking continues. */
	acknowledge: () => void;
	reopen: () => void;
}

const ConsentContext = createContext<ConsentContextValue | null>(null);

const OPEN_EVENT = `${analyticsConfig.consentEventName}:open`;

function dispatch(name: string) {
	if (typeof window !== "undefined") {
		window.dispatchEvent(new CustomEvent(name));
	}
}

function readStatus(): ConsentStatus {
	const value = readConsentCookie();
	return value === "granted" || value === "denied" || value === "acknowledged"
		? value
		: "unknown";
}

/** Window event, so it also reaches the banner's provider from a nested <ConsentProvider>. */
export function openConsentBanner() {
	dispatch(OPEN_EVENT);
}

/**
 * Holds the consent decision in a cookie (host-scoped; cross-subdomain via
 * `analyticsConfig.consentCookieDomain`) and emits a window event on change.
 */
export function ConsentProvider({ children }: { children: ReactNode }) {
	const [status, setStatus] = useState<ConsentStatus>("unknown");
	const [hydrated, setHydrated] = useState(false);
	const [reopened, setReopened] = useState(false);

	useEffect(() => {
		setStatus(readStatus());
		setHydrated(true);
		const onChange = () => {
			setStatus(readStatus());
			setReopened(false);
		};
		const onOpen = () => setReopened(true);
		window.addEventListener(analyticsConfig.consentEventName, onChange);
		window.addEventListener(OPEN_EVENT, onOpen);
		return () => {
			window.removeEventListener(analyticsConfig.consentEventName, onChange);
			window.removeEventListener(OPEN_EVENT, onOpen);
		};
	}, []);

	const decide = useCallback((value: ConsentCookieValue) => {
		writeConsentCookie(value);
		setStatus(value);
		setReopened(false);
		dispatch(analyticsConfig.consentEventName);
	}, []);
	const grant = useCallback(() => decide("granted"), [decide]);
	const deny = useCallback(() => decide("denied"), [decide]);
	const acknowledge = useCallback(() => decide("acknowledged"), [decide]);

	const open =
		hydrated &&
		consentBannerVisible() &&
		(reopened || consentDecisionNeeded(status === "unknown" ? null : status));

	return (
		<ConsentContext.Provider
			value={{
				status,
				mode: consentBannerMode(),
				hydrated,
				open,
				grant,
				deny,
				acknowledge,
				reopen: openConsentBanner,
			}}
		>
			{children}
		</ConsentContext.Provider>
	);
}

export function useConsent(): ConsentContextValue {
	const ctx = useContext(ConsentContext);
	if (!ctx) throw new Error("useConsent must be used within <ConsentProvider>");
	return ctx;
}

/** Renders nothing while the banner is off, so footers can mount it unconditionally. */
export function PrivacySettingsButton({ className }: { className?: string }) {
	const t = useTranslations("consent");
	if (!consentBannerVisible()) return null;
	return (
		<button type="button" className={className} onClick={openConsentBanner}>
			{t("privacySettings")}
		</button>
	);
}

export function ConsentPrivacyLink({
	href,
	label,
}: {
	href: string | undefined;
	label: string;
}) {
	if (!href) return null;
	return (
		<a
			href={href}
			className="text-foreground underline underline-offset-4 hover:no-underline"
		>
			{label}
		</a>
	);
}

/** Minimal GDPR banner; replace it with your own UI via `useConsent()`. */
export function ConsentBanner({ privacyHref }: { privacyHref?: string } = {}) {
	const t = useTranslations("consent");
	const { mode, open: visible, grant, deny, acknowledge } = useConsent();
	const bannerRef = useRef<HTMLDivElement>(null);
	const spacerRef = useRef<HTMLDivElement>(null);
	const pathname = usePathname();
	const [reservedPx, setReservedPx] = useState(0);

	// Reserve the strip under the floating banner (scroll padding + spacer) so
	// focused elements and the page end stay clear of it; no spacer when the page
	// fits. Re-measured on resize and route change.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `pathname` only re-runs the measurement after a client-side navigation.
	useEffect(() => {
		const el = bannerRef.current;
		if (!visible || !el) return;
		const root = document.documentElement;
		const update = () => {
			// +1: fractional heights round `scrollHeight` down.
			const px = Math.max(
				0,
				Math.ceil(window.innerHeight - el.getBoundingClientRect().top) + 1,
			);
			const pageHeight =
				root.scrollHeight - (spacerRef.current?.offsetHeight ?? 0);
			setReservedPx(pageHeight > window.innerHeight ? px : 0);
			root.style.scrollPaddingBottom = `${px}px`;
		};
		update();
		// `update` subtracts the spacer, so its own resize settles on the same value.
		const observer = new ResizeObserver(update);
		observer.observe(el);
		observer.observe(document.body);
		observer.observe(root);
		window.addEventListener("resize", update);
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", update);
			root.style.scrollPaddingBottom = "";
		};
	}, [visible, pathname]);

	if (!visible) return null;

	return (
		<>
			<div ref={spacerRef} aria-hidden="true" style={{ height: reservedPx }} />
			<div
				ref={bannerRef}
				role="dialog"
				aria-label={mode === "notice" ? t("notice.label") : t("title")}
				className="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-2xl flex-col gap-3 rounded-xl border bg-background p-4 shadow-lg sm:flex-row sm:items-center sm:gap-4"
			>
				{mode === "notice" ? (
					<p className="flex-1 text-sm">
						{t("notice.description")}{" "}
						<ConsentPrivacyLink href={privacyHref} label={t("privacyPolicy")} />
					</p>
				) : (
					<div className="flex-1 text-sm">
						<p className="font-medium">{t("title")}</p>
						<p className="text-muted-foreground">
							{t("description")}{" "}
							<ConsentPrivacyLink
								href={privacyHref}
								label={t("privacyPolicy")}
							/>
						</p>
					</div>
				)}
				<div className="flex gap-2">
					<Button type="button" variant="outline" size="sm" onClick={deny}>
						{mode === "notice" ? t("notice.optOut") : t("deny")}
					</Button>
					<Button
						type="button"
						size="sm"
						onClick={mode === "notice" ? acknowledge : grant}
					>
						{mode === "notice" ? t("notice.ok") : t("accept")}
					</Button>
				</div>
			</div>
		</>
	);
}
