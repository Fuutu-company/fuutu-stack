import { config } from "@fuutu/config";
import { afterEach, beforeEach } from "vitest";

type OrganizationsMode = typeof config.features.organizationsMode;

/**
 * Pins `config.features.organizationsMode` for every test of the calling
 * file. Kit tests must not depend on the app's mode: an app in "forced"
 * mode refuses personal chat and credits (QA N4), so tests of the
 * personal paths pin the mode they exercise.
 */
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
