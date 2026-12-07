import { createLogger } from "@fuutu/logs";
import { ORPCError } from "@orpc/server";

const log = createLogger({ scope: "api:organizations" });

/** Sent as `data.reason` so the client can show a localized message. */
export const INVITATION_REFUSAL_REASONS = [
	"already_invited",
	"already_member",
	"invalid_role",
	"role_not_allowed",
	"not_allowed",
	"invitation_limit",
	"invalid_email",
] as const;

export type InvitationRefusalReason =
	(typeof INVITATION_REFUSAL_REASONS)[number];

type Refusal = {
	code: "BAD_REQUEST" | "FORBIDDEN" | "CONFLICT";
	status: 400 | 403 | 409;
	reason: InvitationRefusalReason;
	message: string;
};

const REFUSALS: Record<string, Refusal> = {
	USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION: {
		code: "CONFLICT",
		status: 409,
		reason: "already_invited",
		message: "This email already has a pending invitation",
	},
	USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION: {
		code: "CONFLICT",
		status: 409,
		reason: "already_member",
		message: "This user is already a member",
	},
	ROLE_NOT_FOUND: {
		code: "BAD_REQUEST",
		status: 400,
		reason: "invalid_role",
		message: "Invalid role",
	},
	YOU_ARE_NOT_ALLOWED_TO_INVITE_USER_WITH_THIS_ROLE: {
		code: "FORBIDDEN",
		status: 403,
		reason: "role_not_allowed",
		message: "Not allowed to invite with this role",
	},
	YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION: {
		code: "FORBIDDEN",
		status: 403,
		reason: "not_allowed",
		message: "Not allowed to invite members",
	},
	INVITATION_LIMIT_REACHED: {
		code: "FORBIDDEN",
		status: 403,
		reason: "invitation_limit",
		message: "Invitation limit reached",
	},
	INVALID_EMAIL: {
		code: "BAD_REQUEST",
		status: 400,
		reason: "invalid_email",
		message: "Invalid email",
	},
};

const FALLBACK = {
	400: "BAD_REQUEST",
	403: "FORBIDDEN",
	404: "NOT_FOUND",
	409: "CONFLICT",
	429: "TOO_MANY_REQUESTS",
} as const;

type BetterAuthApiError = Error & {
	statusCode: number;
	body?: unknown;
};

function isBetterAuthApiError(err: unknown): err is BetterAuthApiError {
	return (
		err instanceof Error &&
		err.name === "APIError" &&
		"statusCode" in err &&
		typeof err.statusCode === "number"
	);
}

// Better Auth throws `ROLE_NOT_FOUND` without `body.code`, only as a message prefix.
function errorCode(err: BetterAuthApiError): string | undefined {
	const body = err.body;
	if (typeof body === "object" && body !== null && "code" in body) {
		const { code } = body as { code: unknown };
		if (typeof code === "string") return code;
	}
	return /^([A-Z_]+):/.exec(err.message)?.[1];
}

/** Maps a `createInvitation` refusal to a typed 4xx with `data.reason` instead of a 500; null otherwise. */
export function toInvitationError(
	err: unknown,
): ORPCError<string, { reason: InvitationRefusalReason } | undefined> | null {
	if (!isBetterAuthApiError(err)) return null;
	const code = errorCode(err);
	const refusal = code ? REFUSALS[code] : undefined;
	if (refusal) {
		log.info("invitation refused", {
			code,
			statusCode: err.statusCode,
			message: err.message,
		});
		return new ORPCError(refusal.code, {
			status: refusal.status,
			message: refusal.message,
			data: { reason: refusal.reason },
		});
	}
	if (err.statusCode in FALLBACK) {
		log.warn("invitation refused (unmapped Better Auth error)", {
			code,
			statusCode: err.statusCode,
			message: err.message,
		});
		return new ORPCError(FALLBACK[err.statusCode as keyof typeof FALLBACK], {
			message: "Invitation could not be created",
		});
	}
	return null;
}
