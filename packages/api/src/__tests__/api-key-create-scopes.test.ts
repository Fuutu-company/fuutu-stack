import { afterEach, describe, expect, it } from "vitest";
import {
	creatableApiKeyScopes,
	missingCreateScopeFeature,
} from "../api-key-create-scopes";
import { apiConfig } from "../config";

const gates = apiConfig as {
	apiKeyCreateScopeFeatures: Record<string, string>;
};
const appGates = gates.apiKeyCreateScopeFeatures;

describe("apiConfig.apiKeyCreateScopeFeatures", () => {
	afterEach(() => {
		gates.apiKeyCreateScopeFeatures = appGates;
	});

	it("is off by default: every scope is creatable, nothing is missing", () => {
		gates.apiKeyCreateScopeFeatures = {};
		expect(creatableApiKeyScopes([])).toEqual([...apiConfig.apiKeyScopes]);
		expect(missingCreateScopeFeature([], undefined)).toBeNull();
		expect(missingCreateScopeFeature([], ["api"])).toBeNull();
	});

	it("offers only the scopes whose feature the org has", () => {
		gates.apiKeyCreateScopeFeatures = { api: "pro", versioning: "pro" };
		expect(creatableApiKeyScopes([], ["mcp", "api", "versioning"])).toEqual([
			"mcp",
		]);
		expect(
			creatableApiKeyScopes(["pro"], ["mcp", "api", "versioning"]),
		).toEqual(["mcp", "api", "versioning"]);
	});

	it("names the missing feature, treating an unscoped key as every scope", () => {
		gates.apiKeyCreateScopeFeatures = { api: "pro" };
		expect(missingCreateScopeFeature([], ["mcp"])).toBeNull();
		expect(missingCreateScopeFeature([], ["mcp", "api"])).toBe("pro");
		expect(missingCreateScopeFeature([], undefined)).toBe("pro");
		expect(missingCreateScopeFeature([], [])).toBe("pro");
		expect(missingCreateScopeFeature(["pro"], undefined)).toBeNull();
	});
});
