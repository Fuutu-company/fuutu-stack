import { config } from "@fuutu/config";
import { afterEach, beforeEach } from "vitest";

type OrganizationsMode = typeof config.features.organizationsMode;

/** Pins `organizationsMode` for the calling file, so kit tests don't depend on the app's mode. */
export function pinOrganizationsMode(mode: OrganizationsMode): void {
	// The config is read-only for app code; a test pins it deliberately.
	const features = config.features as { organizationsMode: OrganizationsMode };
	let previous: OrganizationsMode;
	beforeEach(() => {
		previous = features.organizationsMode;
		features.organizationsMode = mode;
	});
	afterEach(() => {
		features.organizationsMode = previous;
	});
}
