import type { z } from "zod";

/**
 * App-owned — the kit never changes this file's content after release;
 * fill it for your app.
 * Your env vars, merged into the kit schemas. Client vars also need
 * one literal `process.env.NEXT_PUBLIC_X` read each in `appClientRuntimeEnv`
 * (Next.js inlines only literal reads). Kit key collisions throw. Docs: deployment/environment-variables
 */
export const appServerEnv = {} satisfies z.ZodRawShape;

export const appClientEnv = {} satisfies Record<
	`NEXT_PUBLIC_${string}`,
	z.ZodType
>;

export const appClientRuntimeEnv = {} satisfies Record<
	keyof typeof appClientEnv,
	string | undefined
>;
