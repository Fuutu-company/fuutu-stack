/** Type-safe partial mock: only the provided keys exist at runtime, so treat it as a test double. */
export function createMock<T>(partial: Partial<T>): T {
	return partial as T;
}
