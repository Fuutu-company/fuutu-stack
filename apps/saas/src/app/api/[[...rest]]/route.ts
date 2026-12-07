import { app } from "@fuutu/api";
import type { NextRequest } from "next/server";

/** Forwards every `/api/*` request to the Hono app. Docs: api/how-it-works */
async function handler(request: NextRequest) {
	return app.fetch(request);
}

export {
	handler as GET,
	handler as HEAD,
	handler as POST,
	handler as PUT,
	handler as PATCH,
	handler as DELETE,
	handler as OPTIONS,
};
