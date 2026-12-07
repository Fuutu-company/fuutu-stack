/** Exactly one of userId / organizationId is set; Prisma has no CHECK constraints, so every write path calls this. */
export function assertSingleOwner(owner: {
	userId?: string | null;
	organizationId?: string | null;
}): void {
	if (Boolean(owner.userId) === Boolean(owner.organizationId)) {
		throw new Error(
			"owner invariant: exactly one of userId / organizationId must be set",
		);
	}
}
