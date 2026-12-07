import { z } from "zod";

// Better Auth and Prisma set no id length, so a tighter cap would make valid records unreachable.
export const RECORD_ID_MAX = 255;

export const recordIdSchema = z.string().min(1).max(RECORD_ID_MAX);
