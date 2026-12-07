import type { AppUrls } from "./lib/urls";

/**
 * App-owned: the kit never changes this file. Extra or replaced marketing URLs,
 * merged over the kit `urls` (a kit key set here replaces it whole). Read by
 * client components: import only client-safe modules. Keep `satisfies AppUrls`
 * so `urls.<key>` stays typed.
 */
export const appUrls = {} satisfies AppUrls;
