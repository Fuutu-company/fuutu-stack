/**
 * Extra evlog drains from `LOG_DRAIN`, on top of console output.
 * Docs: observability/logging/drains
 */
import type { DrainContext, DrainFn } from "evlog";
import { type DrainId, logsConfig } from "./config";

// Lazy imports so missing credentials don't crash console-only packages.
type AdapterDrainFn = (ctx: DrainContext | DrainContext[]) => Promise<void>;

async function loadDrain(id: DrainId): Promise<DrainFn | null> {
	let adapter: AdapterDrainFn | null = null;
	switch (id) {
		case "sentry": {
			const { createSentryDrain } = await import("evlog/sentry");
			adapter = createSentryDrain() as AdapterDrainFn;
			break;
		}
		case "axiom": {
			const { createAxiomDrain } = await import("evlog/axiom");
			adapter = createAxiomDrain() as AdapterDrainFn;
			break;
		}
		case "fs": {
			const { createFsDrain } = await import("evlog/fs");
			adapter = createFsDrain() as AdapterDrainFn;
			break;
		}
		case "memory": {
			const { createMemoryDrain } = await import("evlog/memory");
			adapter = createMemoryDrain() as AdapterDrainFn;
			break;
		}
	}
	if (!adapter) return null;
	return ((ctx: DrainContext) => adapter(ctx)) as DrainFn;
}

let cachedDrains: DrainFn[] | null = null;
let drainPromise: Promise<DrainFn[]> | null = null;

/** Must be awaited, or drains silently never attach. A failed load is retried on the next call. */
export function resolveDrains(): Promise<DrainFn[]> {
	if (cachedDrains) return Promise.resolve(cachedDrains);
	if (!drainPromise) {
		drainPromise = (async () => {
			const configured = logsConfig.drains;
			const drains: DrainFn[] = [];
			for (const id of configured) {
				try {
					const drain = await loadDrain(id);
					if (drain) drains.push(drain);
				} catch (error) {
					console.warn(
						`[logs] Failed to load drain "${id}" — falling back to console only.`,
						error,
					);
				}
			}
			if (configured.length > 0 && drains.length === 0) {
				console.warn(
					`[logs] LOG_DRAIN is set (${configured.join(",")}) but no drain attached — console only.`,
				);
			}
			cachedDrains = drains;
			return drains;
		})().catch((error: unknown) => {
			drainPromise = null;
			throw error;
		});
	}
	return drainPromise;
}

/** Tests only. */
export function resetDrains(): void {
	cachedDrains = null;
	drainPromise = null;
}

/** Fans out to all drains in parallel. */
export function combineDrains(drains: DrainFn[]): DrainFn | undefined {
	if (drains.length === 0) return undefined;
	// Always wrap, so a throwing drain can't break evlog's emit path. Warns once
	// per drain via console; evlog's own adapters swallow delivery failures.
	const warned = new Set<number>();
	return (async (ctx: DrainContext) => {
		const results = await Promise.allSettled(drains.map((d) => d(ctx)));
		for (const [index, result] of results.entries()) {
			if (result.status === "rejected" && !warned.has(index)) {
				warned.add(index);
				console.warn(
					`[logs] drain #${index} failed at runtime — continuing with remaining drains.`,
					result.reason,
				);
			}
		}
	}) as DrainFn;
}
