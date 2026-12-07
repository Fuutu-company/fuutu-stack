import { config } from "@fuutu/config";
import { env } from "@fuutu/env/marketing";
import { appUrls } from "../app-urls";

const marketingBase = env.NEXT_PUBLIC_MARKETING_URL ?? "https://fuutustack.com";
const docsBase = env.NEXT_PUBLIC_DOCS_URL ?? "https://docs.fuutustack.com";
const appBase = env.NEXT_PUBLIC_SAAS_URL ?? "https://app.fuutustack.com";

export type AppUrls = Readonly<
	Record<string, string | Readonly<Record<string, string>>>
>;

const kitUrls = {
	marketing: marketingBase,
	docs: docsBase,
	app: appBase,
	github: config.app.contact.githubUrl,
	design: `${appBase}/design`,
	auth: {
		signIn: `${appBase}/auth/sign-in`,
		signUp: `${appBase}/auth/sign-up`,
	},
	dashboard: `${appBase}/dashboard`,
} as const;

export const urls: Omit<typeof kitUrls, keyof typeof appUrls> & typeof appUrls =
	{ ...kitUrls, ...appUrls };
