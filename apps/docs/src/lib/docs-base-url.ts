import { env } from "@fuutu/env/docs";
import { getBaseUrl } from "@fuutu/utils";

export function docsBaseUrl(): string {
	return getBaseUrl({ override: env.NEXT_PUBLIC_DOCS_URL, defaultPort: 4000 });
}
