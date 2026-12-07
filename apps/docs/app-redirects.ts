import type { NextConfig } from "next";

type Redirect = Awaited<
	ReturnType<NonNullable<NextConfig["redirects"]>>
>[number];

/**
 * App-owned: the kit never changes this file. Redirects for moved or renamed
 * docs pages, served by `next.config.ts`; the default locale lives under
 * `/docs/…`, others under `/<locale>/docs/…`.
 */
export const appRedirects: Redirect[] = [];
