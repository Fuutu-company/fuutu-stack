// Turns an app's `appExcludedTests` (apps/<app>/tests/app-excluded.ts) into Playwright config fields.

const isFileGlob = (entry) =>
	entry.includes("*") || /\.[cm]?[jt]sx?$/.test(entry);

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * File globs → `testIgnore`, titles → `grepInvert` (literal substring). An empty list returns `{}`.
 * @param {readonly string[]} rawEntries
 * @returns {{ testIgnore?: string[]; grepInvert?: RegExp }}
 */
export function excludedTestsConfig(rawEntries) {
	// An empty entry would compile to a pattern matching every title.
	const entries = rawEntries.map((e) => e.trim()).filter((e) => e !== "");
	const files = entries.filter(isFileGlob);
	const titles = entries.filter((entry) => !isFileGlob(entry));
	return {
		...(files.length > 0 ? { testIgnore: files } : {}),
		...(titles.length > 0
			? { grepInvert: new RegExp(titles.map(escapeRegExp).join("|")) }
			: {}),
	};
}

export const KIT_DEMO_TAG = "@kit-demo";

/**
 * Kit demo specs fail once a buyer replaces the demo, so they run only with `FUUTU_KIT_SOURCE=1`.
 * @param {{ testIgnore?: string[]; grepInvert?: RegExp }} config
 * @param {Record<string, string | undefined>} [env]
 * @returns {{ testIgnore?: string[]; grepInvert?: RegExp | RegExp[] }}
 */
export function withKitDemoFilter(config, env = process.env) {
	if (env.FUUTU_KIT_SOURCE === "1") return config;
	return {
		...config,
		grepInvert: [
			...(config.grepInvert ? [config.grepInvert] : []),
			new RegExp(escapeRegExp(KIT_DEMO_TAG)),
		],
	};
}
