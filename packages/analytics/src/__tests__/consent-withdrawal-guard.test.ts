import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { consentWithdrawalStrategy } from "../consent-withdrawal";
import * as analytics from "../index";
import type { AnalyticsProvider } from "../types";

/** Every provider that injects a script either has `installConsentGate` or is covered by the reload path. */

const SCRIPT_FILE = join(import.meta.dirname, "../script.tsx");

function isProvider(value: unknown): value is AnalyticsProvider {
	return (
		typeof value === "object" &&
		value !== null &&
		typeof (value as AnalyticsProvider).id === "string" &&
		typeof (value as AnalyticsProvider).trackEvent === "function"
	);
}

const providers = Object.values(analytics as Record<string, unknown>).filter(
	isProvider,
);

describe("analytics consent withdrawal guard", () => {
	it("finds the exported providers", () => {
		expect(providers.map((p) => p.id)).toContain("umami");
	});

	it("every script provider has a consent gate or is covered by the reload path", () => {
		const uncovered = providers
			.filter((p) => typeof p.getScriptProps === "function")
			.filter(
				(p) =>
					typeof p.installConsentGate !== "function" &&
					consentWithdrawalStrategy(p) !== "reload",
			)
			.map((p) => p.id);
		expect(uncovered).toEqual([]);
	});

	it("<AnalyticsScript /> reloads the page when the reload path says so", () => {
		const source = readFileSync(SCRIPT_FILE, "utf8");
		expect(source).toMatch(/needsReloadOnConsentChange\(/);
		expect(source).toMatch(/location\.reload\(\)/);
	});
});
