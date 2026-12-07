/**
 * Guards a procedure carries, read from the built router by `router-policy.test.ts`.
 * A marker never changes what a middleware does.
 */
export type PolicyMarker = {
	rateLimit?: true;
	denyImpersonation?: true;
	sessionOnly?: true;
	systemAdmin?: true;
	/** The procedure's own audit event id (`audited` or `audited.delegated`). */
	audit?: string;
	auditTarget?: true;
	auditDelegated?: true;
	auditCapture?: true;
};

const markers = new WeakMap<object, PolicyMarker>();

/** Records `marker` on `middleware` and returns it. */
export function markPolicy<T extends object>(
	middleware: T,
	marker: PolicyMarker,
): T {
	markers.set(middleware, { ...markers.get(middleware), ...marker });
	return middleware;
}

/** The union of the markers on a procedure's `~orpc.middlewares`. */
export function readPolicy(middlewares: readonly unknown[]): PolicyMarker {
	const policy: PolicyMarker = {};
	for (const middleware of middlewares) {
		if (typeof middleware !== "function") continue;
		Object.assign(policy, markers.get(middleware));
	}
	return policy;
}
