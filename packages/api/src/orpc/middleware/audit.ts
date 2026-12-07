/**
 * Audit capture for oRPC procedures: `auditCapture` records `api.<path>` for mutations that recorded
 * nothing themselves, `audited()` records a procedure's own event, `audited.delegated()` marks one recorded elsewhere.
 * Docs: observability/logging/audit-events
 */
import {
	type AuditChange,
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

type CallerContext = {
	session?: {
		user?: { id: string } | null;
		session?: unknown;
	} | null;
	apiKey?: { id: string } | null;
	/** Its request id ties audit rows to the API log. */
	log?: { getContext?: () => unknown };
};

type Caller = Pick<
	AuditRecordInput,
	"userId" | "actorType" | "actorId" | "impersonatorId" | "ip" | "userAgent"
>;

/**
 * The caller as audit actor (`null` if anonymous). During impersonation the admin is the
 * impersonator and the support staff's IP and user agent are left out.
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

/** Beyond this, refusals are not recorded (log flood). */
const DENIED_ROWS_PER_CALLER = { maxRequests: 10, windowMs: 60_000 };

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
					// Only an event actually recorded in this call replaces the generic row, not a marker.
					if (config.capture.genericMutations && tracker.recorded === 0) {
						await audit.record(eventId, {
							...caller,
							organizationId: organizationIdOf(input),
							details: { inputKeys: inputKeysOf(input) },
						});
					}
					return result;
				} catch (error) {
					// Anonymous refusals are scanner noise; known callers are throttled.
					if (
						config.capture.deniedRequests &&
						caller &&
						isDenied(error) &&
						(await deniedRowAllowed(caller))
					) {
						// A refused caller is not proven to belong to the org they named.
						await audit.record(eventId, {
							...caller,
							organizationId: null,
							outcome: "denied",
							details: { code: error.code, inputKeys: inputKeysOf(input) },
						});
					}
					throw error;
				}
			});
		}),
	{ auditCapture: true },
);

/** What an audited procedure's event acts on: an id, or `{ type?, id, label? }`. */
export type AuditTarget =
	| { type?: string; id: string; label?: string | null }
	| string
	| null
	| undefined;

export type AuditMapperArgs<TInput, TOutput, TContext = unknown> = {
	input: TInput;
	result: TOutput;
	context: TContext;
};

export type AuditedOptions<TInput, TOutput, TContext = unknown> = {
	/** What the event acts on; give a `label` (name, key prefix, host) so the log can say which. */
	target?: (args: AuditMapperArgs<TInput, TOutput, TContext>) => AuditTarget;
	/** What happened — fields outside the event's `details` schema are dropped. */
	details?: (
		args: AuditMapperArgs<TInput, TOutput, TContext>,
	) => Record<string, unknown> | undefined;
	changes?: (
		args: AuditMapperArgs<TInput, TOutput, TContext>,
	) => Record<string, AuditChange> | undefined;
	/** Defaults to `input.organizationId`. */
	organizationId?: (
		args: AuditMapperArgs<TInput, TOutput, TContext>,
	) => string | null;
};

export function auditTargetFields(
	target: AuditTarget,
): Pick<AuditRecordInput, "targetType" | "targetId" | "targetLabel"> {
	if (!target) return {};
	if (typeof target === "string") return { targetId: target };
	return {
		...(target.type ? { targetType: target.type } : {}),
		targetId: target.id,
		targetLabel: target.label ?? null,
	};
}

/**
 * Records the catalog event `id` after the handler succeeded. Place it after `.input()` for a typed `input`.
 * Docs: observability/logging/audit-events
 */
export function audited<
	TInput = unknown,
	TOutput = unknown,
	TContext = unknown,
>(
	id: AuditEventIdInput,
	options: AuditedOptions<TInput, TOutput, TContext> = {},
) {
	return markPolicy(
		os
			.$context<CallerContext>()
			.middleware(async ({ context, next }, input) => {
				const result = await next();
				const args: AuditMapperArgs<TInput, TOutput, TContext> = {
					input: input as TInput,
					result: result.output as TOutput,
					context: context as TContext,
				};
				// The mutation already succeeded: a failing mapper costs a field, never the response.
				const safely = <T>(field: string, fn: () => T): T | undefined => {
					try {
						return fn();
					} catch (error) {
						log.error("audited() mapper failed", {
							event: id,
							field,
							error: error instanceof Error ? error.message : String(error),
						});
						return undefined;
					}
				};
				const target = safely("target", () => options.target?.(args));
				const organizationId = options.organizationId
					? safely("organizationId", () => options.organizationId?.(args))
					: organizationIdOf(input);
				await audit.record(id, {
					...auditCaller(context),
					organizationId: organizationId ?? null,
					...auditTargetFields(target),
					details: safely("details", () => options.details?.(args)),
					changes: safely("changes", () => options.changes?.(args)),
				});
				return result;
			}),
		{ audit: id, ...(options.target ? { auditTarget: true as const } : {}) },
	);
}

/** Marks a procedure whose event is recorded elsewhere (`where`, for readers); the generic net stays on. */
audited.delegated = (id: string, _where: string) =>
	markPolicy(
		os.middleware(({ next }) => next()),
		{ audit: id, auditDelegated: true },
	);

/** Records `id` from inside a handler; mark the procedure with `audited.delegated(id, "handler")`. */
export function recordAudit(
	context: CallerContext,
	id: AuditEventIdInput,
	fields: Omit<AuditRecordInput, keyof Caller> = {},
): Promise<void> {
	return audit.record(id, { ...auditCaller(context), ...fields });
}
