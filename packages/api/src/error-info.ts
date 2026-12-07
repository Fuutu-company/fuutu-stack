import { env } from "@fuutu/env/saas";

/** Log-safe shape of a thrown value; a raw `Error` serializes to `{}`. */
export function errorInfo(err: unknown): {
	name?: string;
	message: string;
	stack?: string;
} {
	if (!(err instanceof Error)) return { message: String(err) };
	return {
		name: err.name,
		message: err.message,
		...(env.NODE_ENV !== "production" && err.stack ? { stack: err.stack } : {}),
	};
}
