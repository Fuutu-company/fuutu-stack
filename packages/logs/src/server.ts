/** Server-only entry: keeps evlog and the Node-only drains out of browser bundles. */
import { initLogger as evlogInitLogger } from "evlog";
import { logsConfig } from "./config";
import { combineDrains, resolveDrains } from "./drains";

let initPromise: Promise<void> | null = null;

interface EvlogRegistry {
	config?: { locked?: boolean };
}

/**
 * Same as evlog's `lockLogger()`, which evlog 2.x does not export. Stops evlog
 * integrations from re-initializing and wiping our drains (`initLogger` is
 * last-call-wins). Duck-typed: no-ops if evlog reshapes the registry.
 */
function lockEvlogLogger(): void {
	// evlog records every loaded major under this unversioned global key.
	const majors: unknown = Reflect.get(globalThis, Symbol.for("evlog.majors"));
	if (!(majors instanceof Set)) return;
	for (const major of majors) {
		const registry: EvlogRegistry | undefined = Reflect.get(
			globalThis,
			Symbol.for(`evlog.registry.v${String(major)}`),
		);
		if (registry?.config) registry.config.locked = true;
	}
}

/**
 * Initializes evlog with the configured drains, once per process; a failed init
 * is retried on the next call. Without it evlog logs to the console only.
 */
export function initLogs(options?: {
	service?: string;
	enabled?: boolean;
}): Promise<void> {
	if (!initPromise) {
		initPromise = (async () => {
			const drains = await resolveDrains();
			const drain = combineDrains(drains);

			evlogInitLogger({
				enabled: options?.enabled ?? true,
				env: {
					service: options?.service ?? process.env.SERVICE_NAME ?? "fuutu",
				},
				minLevel: logsConfig.level,
				...(drain ? { drain } : {}),
			});
			lockEvlogLogger();
		})().catch((error: unknown) => {
			initPromise = null;
			throw error;
		});
	}
	return initPromise;
}

export {
	type AuditEventTracker,
	type AuditRequestContext,
	getAuditContext,
	runWithAuditContext,
	setAuditContext,
	trackAuditEvents,
} from "./audit-context";
export { combineDrains, resetDrains, resolveDrains } from "./drains";
