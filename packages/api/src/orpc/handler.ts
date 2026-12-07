import { createLogger } from "@fuutu/logs";
import { withEvlog } from "@fuutu/logs/orpc";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { onError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { ResponseHeadersPlugin } from "@orpc/server/plugins";
import { router } from "./router";

const log = createLogger({ scope: "rpc-handler" });

// One evlog wide event per request; injects `context.log`.
export const rpcHandler = withEvlog(
	new RPCHandler(router, {
		// `context.resHeaders`, for forwarding Better Auth's Set-Cookie.
		plugins: [new ResponseHeadersPlugin()],
		clientInterceptors: [
			onError((error) => {
				log.error("[RPC Error]", { err: error });
			}),
		],
	}),
);

export const openApiHandler = withEvlog(
	new OpenAPIHandler(router, {
		plugins: [new ResponseHeadersPlugin()],
		clientInterceptors: [
			onError((error) => {
				log.error("[OpenAPI Error]", { err: error });
			}),
		],
	}),
);
