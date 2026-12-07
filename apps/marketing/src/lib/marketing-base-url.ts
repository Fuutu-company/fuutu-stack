import { env } from "@fuutu/env/marketing";
import { getBaseUrl } from "@fuutu/utils";

export function marketingBaseUrl(): string {
	return getBaseUrl({
		override: env.NEXT_PUBLIC_MARKETING_URL,
		defaultPort: 3001,
	});
}
