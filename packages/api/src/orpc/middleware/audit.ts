/**
 * Audit capture for oRPC procedures.
 *
 * - `auditCapture` (in `publicProcedure`, so on every procedure): puts the
 *   authenticated caller on the request's audit context and records
 *   `api.<procedure path>` for every mutation that did not actually record
 *   an event of its own during the call — the safety net. Markers never
 *   switch it off; only a recorded (or config-disabled) event does. A
 *   mutation refused as UNAUTHORIZED/FORBIDDEN for a known caller is
 *   recorded with `outcome: "denied"`, throttled per caller.
 * - `audited(id, …)`: the procedure's own catalog event, recorded after the
 *   handler succeeded.
 * - `audited.delegated(id, where)`: the event is recorded elsewhere (a
 *   Better Auth hook, the handler) — tells the router policy test the
 *   procedure is covered. If nothing is recorded, the net still writes.
 *
 * Recording only enqueues (`@fuutu/logs` writer) — no request waits for
 * the database.
 */
import {
	type AuditEventIdInput,
	type AuditRecordInput,
	audit,
	createLogger,
	getActiveAuditConfig,
} from "@fuutu/logs";
import { setAuditContext, trackAuditEvents } from "@fuutu/logs/server";
import { defaultRateLimitStore } from "@fuutu/utils/rate-limit";
import { ORPCError, os } from "@orpc/server";
import { markPolicy } from "../policy-markers";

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

const log = createLogger({ scope: "audit" });

/** Denied rows per caller — beyond it refusals are not recorded (log flood). */
const DENIED_ROWS_PER_CALLER = { maxRequests: 10, windowMs: 60_000 };

/** Whether this refusal may still be recorded for `caller` (per-caller throttle). */
async function deniedRowAllowed(caller: Caller): Promise<boolean> {
	try {
		const { allowed } = await defaultRateLimitStore.check(
			`audit-denied:${caller.actorType}:${caller.actorId ?? caller.userId}`,
			DENIED_ROWS_PER_CALLER,
		);
		return allowed;
	} catch {
		return true;
	}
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
			return trackAuditEvents(async (tracker) => {
				try {
					const result = await next();
					// Markers (`audited.delegated`, systemAdminProcedure's
					// `admin.*`) are not enough — only an event actually
					// recorded during this call replaces the generic row.
					if (config.capture.genericMutations && tracker.recorded === 0) {
						await audit.record(eventId, {
							...caller,
							organizationId: organizationIdOf(input),
							metadata: { inputKeys: inputKeysOf(input) },
						});
					}
					return result;
				} catch (error) {
					// Anonymous refusals are scanner noise — only known callers,
					// throttled per caller so nobody can flood the log.
					if (
						config.capture.deniedRequests &&
						caller &&
						isDenied(error) &&
						(await deniedRowAllowed(caller))
					) {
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
			});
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
				// The mutation already succeeded: a failing callback costs a
				// field of the audit row, never the response.
				const safely = <T>(field: string, fn: () => T): T | undefined => {
					try {
						return fn();
					} catch (error) {
						log.error("audited() callback failed", {
							event: id,
							field,
							error: error instanceof Error ? error.message : String(error),
						});
						return undefined;
					}
				};
				const target = safely("target", () =>
					options.target?.(typedInput, output),
				);
				const organizationId = options.organizationId
					? safely("organizationId", () =>
							options.organizationId?.(typedInput, output),
						)
					: organizationIdOf(input);
				await audit.record(id, {
					...auditCaller(context),
					organizationId: organizationId ?? null,
					...(typeof target === "string"
						? { targetId: target }
						: target
							? { targetType: target.type, targetId: target.id }
							: {}),
					metadata: safely("metadata", () =>
						options.metadata?.(typedInput, output),
					),
				});
				return result;
			}),
		{ audit: id },
	);
}

/**
 * Marks a procedure whose event `id` is recorded elsewhere — `where` names
 * the place (kept for readers; the marker carries the id only). The marker
 * alone never disables the generic net: if nothing is recorded during the
 * call, `api.<path>` is written anyway.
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
