import { randomUUID } from "node:crypto";
import { resolveAIProvider } from "@fuutu/ai";
import { aiConfig } from "@fuutu/ai/config";
import { createLogger } from "@fuutu/logs";
import { paymentsConfig } from "@fuutu/payments/config";
import { PERMISSIONS } from "@fuutu/rbac";
import { eventIterator, ORPCError } from "@orpc/server";
import { z } from "zod";
import { createRateLimitMiddleware } from "../../../orpc/middleware/rate-limit";
import { requireOrgPermissionAccess } from "../../../orpc/org-access";
import { requireOrganizationWhenForced } from "../../../orpc/organization-required";
import {
	denyImpersonation,
	permissionProcedure,
} from "../../../orpc/procedures";
import { recordIdSchema } from "../../../record-id";
import {
	type AiCreditOwner,
	assertAiCredits,
	estimateTokens,
	recordAiUsage,
} from "../metering";
import { textChunks } from "../text-chunks";

const log = createLogger({ scope: "ai-chat" });

// No client `system` role: the system prompt is the server's to set.
const chatInputSchema = z.object({
	messages: z
		.array(
			z.object({
				role: z.enum(["user", "assistant"]),
				content: z.string().min(1).max(10000),
			}),
		)
		.min(1)
		.max(50)
		.refine(
			(messages) =>
				messages.reduce((n, m) => n + m.content.length, 0) <=
				aiConfig.maxPromptChars,
			{ message: "Prompt too long" },
		),
	/**
	 * Organization that pays (organization billing only). Default: the
	 * org an org-scoped API key belongs to, else the session's active
	 * organization, else the caller personally.
	 */
	organizationId: recordIdSchema.optional(),
});

function activeOrganizationOf(session: unknown): string | undefined {
	const inner = (session as { session?: { activeOrganizationId?: unknown } })
		?.session;
	const id = inner?.activeOrganizationId;
	return typeof id === "string" && id.length > 0 ? id : undefined;
}

export const chat = permissionProcedure(PERMISSIONS.USE_AI)
	.use(denyImpersonation)
	.use(createRateLimitMiddleware({ endpoint: "aiChat" }))
	.route({
		method: "POST",
		path: "/ai/chat",
		tags: ["AI"],
		summary: "Chat with AI",
		description:
			'Send messages to AI and receive streaming responses. Event stream: one `message` event per text chunk (JSON string data), then `done`. Billed on the `ai_tokens` credit meter — with organization billing to `organizationId` (default: the API key\'s organization, else the active organization; the caller must be a member with chat access), otherwise to the caller (forced organizations mode: 403, `data.reason: "organization_required"`, when no organization resolves); 402 when the meter blocks.',
	})
	.input(chatInputSchema)
	.output(eventIterator(z.string()))
	.handler(async ({ input, context }) => {
		const owner = await resolveChatOwner(input.organizationId, context);
		const promptTokens = estimateTokens(
			input.messages.map((m) => m.content).join(""),
		);
		const spend = await assertAiCredits(owner, promptTokens, context.user.id);

		const provider = resolveAIProvider();
		const stream = await provider.stream(input.messages);
		// Stateless: one consume per request.
		const idempotencyKey = `ai-chat:${randomUUID()}`;

		// Text chunks as an event stream (oRPC serialises the generator);
		// billed once it ends — also partially on an error or disconnect.
		async function* reply(): AsyncGenerator<string, void, undefined> {
			let fullResponse = "";
			try {
				for await (const chunk of textChunks(stream)) {
					fullResponse += chunk;
					yield chunk;
				}
			} catch (error) {
				log.error("Stream pump failed", { err: error });
				throw error;
			} finally {
				await recordAiUsage(owner, {
					promptTokens,
					reply: fullResponse,
					idempotencyKey,
					reason: "ai.chat",
					spend,
					actorUserId: context.user.id,
				});
			}
		}

		return reply();
	});

/**
 * Who pays for a stateless chat call. Organization billing: the given
 * org, else the API key's org, else the session's active org — always
 * after a membership + `CHAT.CREATE` check. User billing: the caller;
 * an `organizationId` is rejected there.
 */
async function resolveChatOwner(
	organizationId: string | undefined,
	context: {
		user: { id: string };
		session: unknown;
		headers: Headers;
		apiKey: { organizationId: string | null } | null;
	},
): Promise<AiCreditOwner> {
	if (paymentsConfig.billingAttachedTo !== "organization") {
		if (organizationId) {
			throw new ORPCError("BAD_REQUEST", {
				message: "organizationId requires organization billing",
			});
		}
		return { userId: context.user.id };
	}
	const orgId =
		organizationId ??
		context.apiKey?.organizationId ??
		(context.apiKey ? undefined : activeOrganizationOf(context.session));
	// Forced organizations mode: never the caller personally.
	requireOrganizationWhenForced(orgId);
	if (!orgId) return { userId: context.user.id };
	await requireOrgPermissionAccess(
		orgId,
		context.user.id,
		PERMISSIONS.CHAT.CREATE,
		context,
	);
	return { organizationId: orgId };
}
