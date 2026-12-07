/**
 * With `signup.invitationOnly`, sign-up needs a pending invitation for the email. `/sign-up/email` must
 * also name the `invitationId`, binding it to the exact invite so an invited mailbox cannot squat another
 * account; magic link and social callbacks already prove the mailbox.
 */
import { findPendingInvitation, findPendingInvitationById } from "@fuutu/db";
import { APIError } from "better-auth/api";
import { authConfig } from "../config";
import { isSelfServiceSignupPath } from "./signup-policy";

interface SignupContext {
	path?: string;
	body?: Record<string, unknown>;
}

export async function assertInvitationForSignup(
	user: { email?: string | null },
	context?: SignupContext | null,
	invitationOnly: boolean = authConfig.signup.invitationOnly,
): Promise<void> {
	if (!invitationOnly) return;

	// Only self-service paths; admin provisioning and scripts need no invitation.
	if (!isSelfServiceSignupPath(context?.path)) return;

	const email = user.email?.toLowerCase();
	if (!email) {
		throw new APIError("BAD_REQUEST", {
			message: "Email is required for invitation-only signup.",
		});
	}

	if (context?.path === "/sign-up/email") {
		const invitationId = context.body?.invitationId;
		const invite =
			typeof invitationId === "string" && invitationId.length > 0
				? await findPendingInvitationById(invitationId, email)
				: null;
		if (!invite) {
			throw new APIError("FORBIDDEN", {
				message:
					"Sign-up is invitation-only. Use the link from your invite email.",
			});
		}
		return;
	}

	const invite = await findPendingInvitation(email);

	if (!invite) {
		throw new APIError("FORBIDDEN", {
			message: "Sign-up is invitation-only. Please request an invite.",
		});
	}
}
