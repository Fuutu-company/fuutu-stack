/** `{ debug, info, warn, error }` logger over evlog's wide-event form, so metadata reaches every drain. */
import { log as evlogLog } from "evlog";
import { logsConfig } from "./config";
import type { Logger, LoggerOptions, LogLevel, LogMeta } from "./types";

const LEVEL_ORDER: Record<LogLevel, number> = {
	debug: 0,
	info: 1,
	warn: 2,
	error: 3,
};

/** Filters by LOG_LEVEL even when `initLogs` never ran (evlog defaults to debug). */
function isLevelEnabled(level: LogLevel): boolean {
	return LEVEL_ORDER[level] >= LEVEL_ORDER[logsConfig.level];
}

/** Scoped logger: the scope becomes the evlog `tag`, meta is spread into the event. */
export function createLogger(options: LoggerOptions = {}): Logger {
	const { scope } = options;
	const tag = scope ?? "app";

	const emit = (level: LogLevel, message: string, meta?: LogMeta): void => {
		if (!isLevelEnabled(level)) return;
		if (meta && Object.keys(meta).length > 0) {
			evlogLog[level]({ tag, message, ...meta });
		} else {
			evlogLog[level](tag, message);
		}
	};

	return {
		debug: (message: string, meta?: LogMeta) => emit("debug", message, meta),
		info: (message: string, meta?: LogMeta) => emit("info", message, meta),
		warn: (message: string, meta?: LogMeta) => emit("warn", message, meta),
		error: (message: string, meta?: LogMeta) => emit("error", message, meta),
	};
}
