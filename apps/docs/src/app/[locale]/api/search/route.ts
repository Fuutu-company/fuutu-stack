import { env } from "@fuutu/env/docs";
import { createFromSource } from "fumadocs-core/search/server";
import { guardSearch } from "@/lib/search-guard";
import { source } from "@/lib/source";

// Indexes per locale and filters by the `locale` query param.
const search = createFromSource(source);

export const GET = guardSearch(search.GET, {
	trustProxyHeaders: env.TRUST_PROXY_HEADERS === true,
});
