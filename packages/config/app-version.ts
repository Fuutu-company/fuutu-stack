/**
 * Your app's version (root `package.json`), not `KIT_VERSION`. Own subpath so
 * the root package.json never reaches client bundles. Server only. Docs: updates/app-releases
 */
import rootPackage from "../../package.json" with { type: "json" };

export const APP_VERSION: string = rootPackage.version;
