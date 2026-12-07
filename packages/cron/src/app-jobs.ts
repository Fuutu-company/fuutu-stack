import type { CronJob } from "./types";

/**
 * App-owned: your scheduled jobs next to the kit's. Reusing a built-in name
 * replaces it. Jobs must be idempotent; restart the dev server after edits
 * (hot reload does not re-register). Docs: jobs/add-job
 */
export const appJobs: readonly CronJob[] = [];
