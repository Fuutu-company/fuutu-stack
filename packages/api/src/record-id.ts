import { z } from "zod";

/**
 * Upper bound for a stored record's id or slug in API input. Better Auth and
 * Prisma set no length (the columns are `text`; integration tests create
 * 81-character ids), so a tighter cap made valid records unreachable — the
 * admin detail answered 400 and loaded forever (owner review). 255 only
 * bounds the input.
 */
export const RECORD_ID_MAX = 255;

export const recordIdSchema = z.string().min(1).max(RECORD_ID_MAX);
