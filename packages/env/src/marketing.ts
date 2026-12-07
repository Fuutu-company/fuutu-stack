import { createEnv } from "@t3-oss/env-nextjs";
import { publicEnvOptions } from "./public";

/** Public vars only: a marketing feature needing a secret belongs in `apps/saas`. */
export const env = createEnv({
	server: {},
	...publicEnvOptions,
	emptyStringAsUndefined: true,
});
