import type { z } from "zod";

/** Exactly one of userId / organizationId; the DB layer checks too, this fails fast with a clear message. */
export function ownerXorIssue(value: {
	userId?: string | null;
	organizationId?: string | null;
}): string | null {
	if (!value.userId && !value.organizationId) {
		return "either userId or organizationId must be set";
	}
	if (value.userId && value.organizationId) {
		return "only one of userId or organizationId may be set";
	}
	return null;
}

export const ownerXorCheck = <
	T extends z.ZodType<{
		userId?: string | null;
		organizationId?: string | null;
	}>,
>(
	schema: T,
): T =>
	schema.superRefine((value, ctx) => {
		const message = ownerXorIssue(value);
		if (message) {
			ctx.addIssue({ code: "custom", message });
		}
	});
