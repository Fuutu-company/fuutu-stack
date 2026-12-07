export const isUniqueViolation = (err: unknown): boolean =>
	err instanceof Error && "code" in err && err.code === "P2002";

// Prisma reports P2034, driver adapters a `TransactionWriteConflict` cause: both must match or retries never fire.
export const isSerializationConflict = (err: unknown): boolean => {
	if (err instanceof Error && "code" in err && err.code === "P2034") {
		return true;
	}
	return (
		err instanceof Error &&
		typeof err.cause === "object" &&
		err.cause !== null &&
		"kind" in err.cause &&
		err.cause.kind === "TransactionWriteConflict"
	);
};

/** Retries a Serializable transaction (max 5) with jittered backoff: an immediate retry would race the same conflict. */
export const withSerializationRetry = async <T>(
	fn: () => Promise<T>,
): Promise<T> => {
	const maxAttempts = 5;
	for (let attempt = 1; ; attempt++) {
		try {
			return await fn();
		} catch (err) {
			if (!isSerializationConflict(err) || attempt >= maxAttempts) throw err;
			await sleep(20 * 2 ** (attempt - 1) + Math.random() * 20);
		}
	}
};

const sleep = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));
