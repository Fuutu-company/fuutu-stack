import { defineNodeInstrumentation } from "@fuutu/logs/next/instrumentation";

// Only `onRequestError`, not evlog's `register`: its initLogger() is
// last-call-wins and would drop the drains initLogs() sets up below.
const evlogInstrumentation = defineNodeInstrumentation({ service: "saas" });
export const onRequestError = evlogInstrumentation.onRequestError;

export async function register() {
	// Skip the edge compile so Prisma is never bundled for Edge. NEXT_RUNTIME is
	// set by Next.js itself and must be read before env parsing.
	if (process.env.NEXT_RUNTIME !== "nodejs") {
		return;
	}
	const { env } = await import("@fuutu/env/saas");
	const { initLogs } = await import("@fuutu/logs/server");
	const { setPaymentProvider } = await import("@fuutu/payments");
	// A logging outage must not stop boot; console is the boot-code exception
	// (no logger may be up yet).
	try {
		await initLogs({ service: "saas" });
	} catch (err) {
		console.warn(
			"[instrumentation] initLogs failed; continuing without configured log drains",
			err,
		);
	}
	// Audit sinks from LOG_AUDIT_SINK, registered explicitly, never as an import side effect.
	const { registerAuditSinks } = await import("@fuutu/db");
	registerAuditSinks();
	// PAYMENTS_PROVIDER overrides `paymentsConfig.provider` per environment. Read
	// here: `config.ts` must not import `@fuutu/env/saas` (client components import it).
	if (env.PAYMENTS_PROVIDER) {
		setPaymentProvider(env.PAYMENTS_PROVIDER);
	}
	const { registerApp } = await import("./server-init");
	await registerApp();
}
