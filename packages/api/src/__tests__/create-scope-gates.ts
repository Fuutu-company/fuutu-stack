import { afterEach, beforeEach } from "vitest";
import { apiConfig } from "../config";

type Gates = Record<string, string>;

/** Pins `apiConfig.apiKeyCreateScopeFeatures` for the calling file, so kit tests don't depend on the app's gates. */
export function pinCreateScopeGates(gates: Gates = {}): void {
	const config = apiConfig as { apiKeyCreateScopeFeatures: Gates };
	let previous: Gates;
	beforeEach(() => {
		previous = config.apiKeyCreateScopeFeatures;
		config.apiKeyCreateScopeFeatures = gates;
	});
	afterEach(() => {
		config.apiKeyCreateScopeFeatures = previous;
	});
}
