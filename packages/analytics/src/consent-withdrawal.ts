import type { AnalyticsProvider } from "./types";

/** `gate`: the script asks before every send · `reload`: reload the page · `none`: no script. */
export function consentWithdrawalStrategy(
	provider: AnalyticsProvider,
): "gate" | "reload" | "none" {
	if (provider.installConsentGate) return "gate";
	if (provider.getScriptProps) return "reload";
	return "none";
}

/** An ungated, injected script after withdrawal: only a reload removes it. */
export function needsReloadOnConsentChange(
	provider: AnalyticsProvider,
	previous: boolean,
	next: boolean,
): boolean {
	if (!previous || next) return false;
	if (consentWithdrawalStrategy(provider) !== "reload") return false;
	return (provider.getScriptProps?.() ?? null) !== null;
}
