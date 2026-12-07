import deepmerge from "deepmerge";
import { i18nConfig } from "../config";
import type { AppTranslations, Locale, Messages } from "../types";

export type AppName = "marketing" | "saas" | "docs";
type Namespace = "common" | AppName;
type NamespaceLoader = () => Promise<Record<string, unknown>>;
type LocaleLoaders = Record<Namespace, NamespaceLoader> & {
	// App-owned overlay, merged last; optional for dormant locales.
	app?: () => Promise<AppTranslations>;
};

// A configured locale without an entry fails type-checking. The `Partial` arm
// allows dormant locales: loadable bundles that are not routable.
export const namespaceLoaders: Record<Locale, LocaleLoaders> &
	Partial<Record<string, LocaleLoaders>> = {
	en: {
		common: async () =>
			(await import("../translations/en/common/index")).default,
		marketing: async () =>
			(await import("../translations/en/marketing/index")).default,
		saas: async () => (await import("../translations/en/saas/index")).default,
		docs: async () => (await import("../translations/en/docs/index")).default,
		app: async () =>
			(await import("../translations/en/app/index")).appTranslations,
	},
	de: {
		common: async () =>
			(await import("../translations/de/common/index")).default,
		marketing: async () =>
			(await import("../translations/de/marketing/index")).default,
		saas: async () => (await import("../translations/de/saas/index")).default,
		docs: async () => (await import("../translations/de/docs/index")).default,
		app: async () =>
			(await import("../translations/de/app/index")).appTranslations,
	},
};

/** Has registered bundles (dormant included); use it, not `isValidLocale`, to sanitize stored tags. */
export const isKnownLocale = (locale: string): boolean =>
	Object.hasOwn(namespaceLoaders, locale);

const loadNamespace = async (
	locale: string,
	app: Namespace,
): Promise<Record<string, unknown>> => {
	const loaders =
		namespaceLoaders[locale] ?? namespaceLoaders[i18nConfig.defaultLocale];
	const loader = loaders?.[app];
	if (!loader) return {};
	return loader();
};

const mergeMessages = (
	base: Record<string, unknown>,
	overlay: Record<string, unknown> | undefined,
): Record<string, unknown> =>
	overlay
		? deepmerge(base, overlay, { arrayMerge: (_target, source) => source })
		: base;

const loadAppOverlay = async (locale: string): Promise<AppTranslations> => {
	const loaders =
		namespaceLoaders[locale] ?? namespaceLoaders[i18nConfig.defaultLocale];
	return (await loaders?.app?.()) ?? {};
};

export const importLocale = async (
	locale: string,
	app?: AppName,
): Promise<Messages> => {
	const effectiveLocale: string = isKnownLocale(locale)
		? locale
		: i18nConfig.defaultLocale;

	const overlay = await loadAppOverlay(effectiveLocale);
	const common = mergeMessages(
		await loadNamespace(effectiveLocale, "common"),
		overlay.common,
	);
	if (!app) {
		const marketing = mergeMessages(
			await loadNamespace(effectiveLocale, "marketing"),
			overlay.marketing,
		);
		const saas = mergeMessages(
			await loadNamespace(effectiveLocale, "saas"),
			overlay.saas,
		);
		const docs = mergeMessages(
			await loadNamespace(effectiveLocale, "docs"),
			overlay.docs,
		);
		// Nested: its `nav`/`home` would shadow marketing's if spread.
		return { ...common, ...marketing, ...saas, docs } as Messages;
	}
	const appMessages = mergeMessages(
		await loadNamespace(effectiveLocale, app),
		overlay[app],
	);
	return { ...common, ...appMessages } as Messages;
};

export type FallbackChainConfig = {
	// Keeps the type non-weak so entries without `fallbackLocale` stay assignable.
	readonly locales: Record<
		string,
		{ readonly fallbackLocale?: string; [key: string]: unknown }
	>;
	readonly defaultLocale: string;
};

/** `visited` stops configured fallback cycles (a → b → a). */
const buildFallbackChain = (
	locale: string,
	config: FallbackChainConfig,
	visited: ReadonlySet<string>,
): string[] => {
	const chain: string[] = [locale];
	const seen = new Set(visited).add(locale);

	let fallback = config.locales[locale]?.fallbackLocale;
	if (!fallback) {
		// Nearest configured BCP-47 parent ("de-AT-x" → "de").
		let candidate = locale;
		let separator = candidate.lastIndexOf("-");
		while (separator > 0) {
			candidate = candidate.slice(0, separator);
			if (Object.hasOwn(config.locales, candidate)) {
				fallback = candidate;
				break;
			}
			separator = candidate.lastIndexOf("-");
		}
	}

	if (fallback && !seen.has(fallback)) {
		chain.push(...buildFallbackChain(fallback, config, seen));
	}

	return chain;
};

/**
 * Locale → `fallbackLocale` (or BCP-47 parent) → `defaultLocale`. Only the outer
 * call appends `defaultLocale`; appending it inside would invert merge priority.
 */
export const getFallbackChain = (
	locale: string,
	config: FallbackChainConfig = i18nConfig,
): string[] => {
	const chain = buildFallbackChain(locale, config, new Set());
	if (!chain.includes(config.defaultLocale)) {
		chain.push(config.defaultLocale);
	}
	return chain;
};

export const getMessagesForLocale = async (
	locale: string,
	app?: AppName,
): Promise<Messages> => {
	// Lowest priority first. Dedupe on the resolved locale: unknown locales
	// import the default bundle.
	const loadOrder = [
		...new Set(
			getFallbackChain(locale)
				.reverse()
				.map((loc) => (isKnownLocale(loc) ? loc : i18nConfig.defaultLocale)),
		),
	];

	if (loadOrder.length === 1) {
		return await importLocale(loadOrder[0] ?? i18nConfig.defaultLocale, app);
	}

	const messages = await Promise.all(
		loadOrder.map((loc) => importLocale(loc, app)),
	);

	// Arrays replace, never concatenate: concatenation duplicates React keys.
	return messages.reduce(
		(acc, curr) =>
			deepmerge(acc, curr, { arrayMerge: (_target, source) => source }),
		{} as Messages,
	);
};
