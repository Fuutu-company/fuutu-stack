/**
 * Audit capture for oRPC procedures.
 *
 * - `auditCapture` (in `publicProcedure`, so on every procedure): puts the
 *   authenticated caller on the request's audit context and records
 *   `api.<procedure path>` for every mutation that has no event of its own
 *   — the safety net. A mutation refused as UNAUTHORIZED/FORBIDDEN for a
 *   known caller is recorded with `outcome: "denied"`.
 * - `audited(id, …)`: the procedure's own catalog event, recorded after the
 *   handler succeeded.
 * - `audited.delegated(id, where)`: the event is recorded elsewhere (a
 *   Better Auth hook, the handler) — marks the procedure so the generic
 *   row is skipped and the router policy test sees it covered.
 *
 * Recording only enqueues (`@fuutu/logs` writer) — no request waits for
 * the database.
 */
import {
	type AuditEventIdInput,
	type AuditRecordInput,
	audit,
	getActiveAuditConfig,
} from "@fuutu/logs";
import { setAuditContext } from "@fuutu/logs/server";
import { ORPCError, os } from "@orpc/server";
import { markPolicy, readPolicy } from "../policy-markers";

/** What the capture reads from the oRPC context. */
type CallerContext = {
	session?: {
		user?: { id: string } | null;
		session?: unknown;
	} | null;
	apiKey?: { id: string } | null;
	/** evlog's request logger — its request id ties audit rows to the API log. */
	log?: { getContext?: () => unknown };
};

type Caller = Pick<
	AuditRecordInput,
	"userId" | "actorType" | "actorId" | "impersonatorId" | "ip" | "userAgent"
>;

/**
 * The authenticated caller as audit actor, or `null` for anonymous calls.
 * During impersonation the user is the actor, the admin the impersonator,
 * and the request's IP and user agent (support staff's) are left out.
 */
export function auditCaller(context: CallerContext): Caller | null {
	const user = context.session?.user;
	if (!user) return null;
	if (context.apiKey) {
		return {
			userId: user.id,
			actorType: "api_key",
			actorId: context.apiKey.id,
		};
	}
	const impersonatedBy = (
		context.session?.session as { impersonatedBy?: string | null } | undefined
	)?.impersonatedBy;
	if (impersonatedBy) {
		return {
			userId: user.id,
			actorType: "user",
			actorId: user.id,
			impersonatorId: impersonatedBy,
			ip: null,
			userAgent: null,
		};
	}
	return { userId: user.id, actorType: "user", actorId: user.id };
}

const ownEvents = new WeakMap<object, string | null>();

/** The event a procedure records itself (`audited` / `audited.delegated`), cached. */
function ownEventOf(
	procedure: object & { "~orpc": { middlewares: readonly unknown[] } },
) {
	let own = ownEvents.get(procedure);
	if (own === undefined) {
		own = readPolicy(procedure["~orpc"].middlewares).audit ?? null;
		ownEvents.set(procedure, own);
	}
	return own;
}

const organizationIdOf = (input: unknown): string | null => {
	const value = (input as { organizationId?: unknown } | null | undefined)
		?.organizationId;
	return typeof value === "string" && value ? value : null;
};

const inputKeysOf = (input: unknown): string[] | undefined =>
	input && typeof input === "object" && !Array.isArray(input)
		? Object.keys(input).slice(0, 20)
		: undefined;

const isDenied = (error: unknown): error is ORPCError<string, unknown> =>
	error instanceof ORPCError &&
	(error.code === "UNAUTHORIZED" || error.code === "FORBIDDEN");

export const auditCapture = markPolicy(
	os
		.$context<CallerContext>()
		.middleware(async ({ context, path, procedure, next }, input) => {
			const caller = auditCaller(context);
			const requestId = (
				context.log?.getContext?.() as { requestId?: unknown } | undefined
			)?.requestId;
			setAuditContext({
				...caller,
				...(typeof requestId === "string" ? { requestId } : {}),
			});
			if ((procedure["~orpc"].route.method ?? "POST") === "GET") {
				return next();
			}
			const config = getActiveAuditConfig();
			const eventId = `api.${path.join(".")}` as AuditEventIdInput;
			try {
				const result = await next();
				if (config.capture.genericMutations && !ownEventOf(procedure)) {
					await audit.record(eventId, {
						...caller,
						organizationId: organizationIdOf(input),
						metadata: { inputKeys: inputKeysOf(input) },
					});
				}
				return result;
			} catch (error) {
				// Anonymous refusals are scanner noise — only known callers.
				if (config.capture.deniedRequests && caller && isDenied(error)) {
					// No organization: a refused caller is not proven to belong
					// to the one they named, and must not write into its log.
					await audit.record(eventId, {
						...caller,
						organizationId: null,
						outcome: "denied",
						metadata: { code: error.code, inputKeys: inputKeysOf(input) },
					});
				}
				throw error;
			}
		}),
	{ auditCapture: true },
);

type Target = { type?: string; id: string } | string | null | undefined;

export type AuditedOptions<TInput, TOutput> = {
	/** What the event is about — an id (type from the catalog) or `{ type, id }`. */
	target?: (input: TInput, output: TOutput) => Target;
	/** Event metadata — keys outside the event's `metadata` list are dropped. */
	metadata?: (
		input: TInput,
		output: TOutput,
	) => Record<string, unknown> | undefined;
	/** Defaults to `input.organizationId`. */
	organizationId?: (input: TInput, output: TOutput) => string | null;
};

/**
 * Records the catalog event `id` after the handler succeeded, with the
 * caller as actor. Place it after `.input()` for a typed `input`.
 *
 * ```ts
 * .input(createWebhookInput)
 * .use(audited("webhook.endpoint.created", { target: (_, out) => out.id }))
 * ```
 */
export function audited<TInput = unknown, TOutput = unknown>(
	id: AuditEventIdInput,
	options: AuditedOptions<TInput, TOutput> = {},
) {
	return markPolicy(
		os
			.$context<CallerContext>()
			.middleware(async ({ context, next }, input) => {
				const result = await next();
				const typedInput = input as TInput;
				const output = result.output as TOutput;
				const target = options.target?.(typedInput, output);
				await audit.record(id, {
					...auditCaller(context),
					organizationId: options.organizationId
						? options.organizationId(typedInput, output)
						: organizationIdOf(input),
					...(typeof target === "string"
						? { targetId: target }
						: target
							? { targetType: target.type, targetId: target.id }
							: {}),
					metadata: options.metadata?.(typedInput, output),
				});
				return result;
			}),
		{ audit: id },
	);
}

/**
 * Marks a procedure whose event `id` is recorded elsewhere — `where` names
 * the place (kept for readers; the marker carries the id only).
 */
audited.delegated = (id: string, _where: string) =>
	markPolicy(
		os.middleware(({ next }) => next()),
		{ audit: id },
	);

/**
 * Records `id` from inside a handler, with the caller as actor — for
 * events whose organization or target is only known there. Mark the
 * procedure with `audited.delegated(id, "handler")`.
 */
export function recordAudit(
	context: CallerContext,
	id: AuditEventIdInput,
	fields: Omit<AuditRecordInput, keyof Caller> = {},
): Promise<void> {
	return audit.record(id, { ...auditCaller(context), ...fields });
}
