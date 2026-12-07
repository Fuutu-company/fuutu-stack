import { getSafeRedirect } from "@fuutu/utils/redirect";
import {
	AlertCircle,
	AlertTriangle,
	Bell,
	CheckCircle2,
	CreditCard,
	Info,
	KeyRound,
	type LucideIcon,
	ShieldCheck,
	Sparkles,
	Users,
	Webhook,
} from "lucide-react";

/** Kept local so this module stays JSX-free. */
export type NotificationArea = "users" | "billing" | "ai" | "api";

export type NotificationView = {
	id: string;
	type: string;
	title: string;
	body: string;
	data?: unknown;
	readAt: Date | null;
	createdAt: Date;
};

/** Only same-origin relative paths pass, so a crafted payload can't make an open redirect. */
export function notificationHref(data: unknown): string | null {
	if (data === null || typeof data !== "object" || Array.isArray(data)) {
		return null;
	}
	const href = (data as Record<string, unknown>).href;
	if (typeof href !== "string" || !href.trim().startsWith("/")) return null;
	const safe = getSafeRedirect(href, { fallback: "" });
	return safe === "" ? null : safe;
}

export type NotificationKind = {
	key: string;
	icon: LucideIcon;
	/** `null` = neutral ink. */
	area: NotificationArea | null;
	tone: "muted" | "primary" | "destructive";
};

const KINDS: Record<string, NotificationKind> = {
	auth: { key: "auth", icon: ShieldCheck, area: "users", tone: "muted" },
	org: { key: "org", icon: Users, area: "users", tone: "muted" },
	billing: { key: "billing", icon: CreditCard, area: "billing", tone: "muted" },
	ai: { key: "ai", icon: Sparkles, area: "ai", tone: "muted" },
	credits: { key: "ai", icon: Sparkles, area: "ai", tone: "muted" },
	api: { key: "api", icon: KeyRound, area: "api", tone: "muted" },
	webhook: { key: "webhook", icon: Webhook, area: "api", tone: "muted" },
	system: { key: "system", icon: Info, area: null, tone: "primary" },
	info: { key: "info", icon: Info, area: null, tone: "primary" },
	success: { key: "success", icon: CheckCircle2, area: null, tone: "primary" },
	warning: {
		key: "warning",
		icon: AlertTriangle,
		area: null,
		tone: "primary",
	},
	error: {
		key: "error",
		icon: AlertCircle,
		area: null,
		tone: "destructive",
	},
};

const FALLBACK_KIND: NotificationKind = {
	key: "other",
	icon: Bell,
	area: null,
	tone: "muted",
};

export function notificationKind(type: string): NotificationKind {
	return Object.hasOwn(KINDS, type)
		? (KINDS[type] ?? FALLBACK_KIND)
		: FALLBACK_KIND;
}

/** Today by local calendar day. */
export function groupByDay<T extends { createdAt: Date }>(
	items: T[],
	now: Date = new Date(),
): { today: T[]; earlier: T[] } {
	const startOfToday = new Date(now);
	startOfToday.setHours(0, 0, 0, 0);
	const today: T[] = [];
	const earlier: T[] = [];
	for (const item of items) {
		(item.createdAt >= startOfToday ? today : earlier).push(item);
	}
	return { today, earlier };
}

export type NotificationPages<T> = {
	pages: { items: T[] }[];
	pageParams: unknown[];
};

export function patchNotification<T extends { id: string }>(
	data: NotificationPages<T> | undefined,
	id: string,
	patch: Partial<T>,
): NotificationPages<T> | undefined {
	if (!data) return data;
	return {
		...data,
		pages: data.pages.map((page) => ({
			...page,
			items: page.items.map((item) =>
				item.id === id ? { ...item, ...patch } : item,
			),
		})),
	};
}

export function markAllLoadedRead<T extends { readAt: Date | null }>(
	data: NotificationPages<T> | undefined,
	readAt: Date,
): NotificationPages<T> | undefined {
	if (!data) return data;
	return {
		...data,
		pages: data.pages.map((page) => ({
			...page,
			items: page.items.map((item) =>
				item.readAt === null ? { ...item, readAt } : item,
			),
		})),
	};
}

export function removeNotification<T extends { id: string }>(
	data: NotificationPages<T> | undefined,
	id: string,
): NotificationPages<T> | undefined {
	if (!data) return data;
	return {
		...data,
		pages: data.pages.map((page) => ({
			...page,
			items: page.items.filter((item) => item.id !== id),
		})),
	};
}

/** Drops duplicates that shift across page edges. */
export function flattenNotifications<T extends { id: string }>(
	data: NotificationPages<T> | undefined,
): T[] {
	if (!data) return [];
	const seen = new Set<string>();
	const out: T[] = [];
	for (const page of data.pages) {
		for (const item of page.items) {
			if (seen.has(item.id)) continue;
			seen.add(item.id);
			out.push(item);
		}
	}
	return out;
}
