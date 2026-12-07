/** Structural mirror of `UserWithRole` from `@fuutu/auth/types`; importing it would create a dependency cycle. */
interface SessionUser {
	id: string;
	email: string;
	name: string;
	image?: string | null;
	emailVerified?: boolean | null;
	createdAt?: Date | string | null;
	updatedAt?: Date | string | null;
	role?: string | null;
	banned?: boolean | null;
	banReason?: string | null;
	banExpires?: Date | string | null;
}

export function makeUser(overrides: Partial<SessionUser> = {}): SessionUser {
	return {
		id: "user-1",
		email: "test@fuutu.local",
		name: "Test User",
		image: null,
		emailVerified: true,
		createdAt: new Date("2024-01-01"),
		role: "user",
		...overrides,
	};
}

export function makeSession<T>(user: SessionUser | null): T {
	// Importing the real session type would create a cycle (@fuutu/api → @fuutu/test-utils).
	// The inner `session` mirrors Better Auth's getSession(); omitting it would hide real field accesses behind the cast.
	return user
		? ({
				session: {
					user,
					session: {
						id: "session-1",
						token: "test-token",
						userId: user.id,
						expiresAt: new Date(Date.now() + 3_600_000),
						// Signed in just now: steps that need a recent sign-in (API key creation) accept it.
						createdAt: new Date(),
						updatedAt: new Date("2024-01-01"),
					},
				},
				headers: new Headers(),
			} as unknown as T)
		: ({ session: null, headers: new Headers() } as unknown as T);
}
