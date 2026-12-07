import { defineNodeInstrumentation } from "@fuutu/logs/next/instrumentation";

// Only `onRequestError`: evlog's `register` re-runs initLogger (last call wins)
// and would clobber the drains initLogs() configures below.
const evlogInstrumentation = defineNodeInstrumentation({
	service: "marketing",
});
export const onRequestError = evlogInstrumentation.onRequestError;

export async function register() {
	// NEXT_RUNTIME is set by Next.js itself, the one exception to the @fuutu/env rule.
	if (process.env.NEXT_RUNTIME !== "nodejs") {
		return;
	}
	const { initLogs } = await import("@fuutu/logs/server");
	// A logging outage must not take down boot, so warn and continue;
	// console.* is allowed here because no logger may be up yet.
	try {
		await initLogs({ service: "marketing" });
	} catch (err) {
		console.warn(
			"[instrumentation] initLogs failed; continuing without configured log drains",
			err,
		);
	}
}
