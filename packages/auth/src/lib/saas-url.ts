import { env } from "@fuutu/env/saas";

/** For links in auth emails and the passkey relying-party ID. */
export const saasBaseUrl = env.NEXT_PUBLIC_SAAS_URL ?? "http://localhost:3000";
