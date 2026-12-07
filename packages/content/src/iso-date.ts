import { z } from "zod";

/** Rejects dates that would sort as NaN. */
export const isoDate = z
	.string()
	.refine((v) => !Number.isNaN(new Date(v).getTime()), {
		message: "must be a parseable ISO date",
	});
