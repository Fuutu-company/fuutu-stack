import type { CronJob } from "./types";

/**
 * App-owned — the kit never changes this file's content after release;
 * fill it for your app.
 * Your scheduled jobs next to the kit's. Reusing a built-in name
 * replaces it. Jobs must be idempotent; restart the dev server after edits
 * (hot reload does not re-register). Docs: jobs/add-job
 */
export const appJobs: readonly CronJob[] = [];
