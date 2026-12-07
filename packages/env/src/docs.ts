import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";
import { publicEnvOptions } from "./public";

/** Public vars only, like marketing; plus the non-secret `TRUST_PROXY_HEADERS` for the search rate limit. */
export const env = createEnv({
	server: {
		TRUST_PROXY_HEADERS: z
			.stringbool({ truthy: ["1", "true"], falsy: ["0", "false"] })
			.default(false),
	},
	...publicEnvOptions,
	runtimeEnv: {
		...publicEnvOptions.runtimeEnv,
		TRUST_PROXY_HEADERS: process.env.TRUST_PROXY_HEADERS,
	},
	emptyStringAsUndefined: true,
});
