/**
 * The values behind an audit row's sentence (`audit.sentences.<id>` in the
 * log views). Browser-safe, no i18n runtime: the views pick the message,
 * these helpers fill it and say whether it can be filled at all.
 */

type Change = { from: unknown; to: unknown };

const asText = (value: unknown): string | null =>
	typeof value === "string"
		? value || null
		: typeof value === "number" || typeof value === "boolean"
			? String(value)
			: null;

/**
 * ICU values of a sentence: every detail (lists joined), `<field>From` /
 * `<field>To` of each change, then `target` and `actor` — set last, so a
 * detail can never pose as the actor or the target. Missing data stays
 * missing (no "unknown"): `missingSentenceParams` then says so.
 */
export function auditSentenceValues(input: {
	details: Record<string, unknown>;
	changes: Record<string, Change> | null;
	actor: string;
	target: string | null;
}): Record<string, string | number> {
	const values: Record<string, string | number> = {};
	for (const [key, value] of Object.entries(input.details)) {
		if (typeof value === "number" && Number.isFinite(value)) {
			values[key] = value;
			continue;
		}
		const text = Array.isArray(value)
			? value.map(asText).filter(Boolean).join(", ") || null
			: asText(value);
		if (text) values[key] = text;
	}
	// Rows before `changes` stored a role change as fromRole/toRole.
	const legacyFrom = asText(input.details.fromRole);
	const legacyTo = asText(input.details.toRole);
	if (legacyFrom) values.roleFrom = legacyFrom;
	if (legacyTo) values.roleTo = legacyTo;
	for (const [field, change] of Object.entries(input.changes ?? {})) {
		const from = asText(change?.from);
		const to = asText(change?.to);
		if (from) values[`${field}From`] = from;
		if (to) values[`${field}To`] = to;
	}
	delete values.target;
	delete values.actor;
	if (input.target) values.target = input.target;
	values.actor = input.actor;
	return values;
}

/**
 * The argument names an ICU message uses (`{actor}`, `{role, select, …}`,
 * `{rows, plural, …}`), nested ones included — option texts such as
 * `owner {Owner}` are not arguments.
 */
export function icuMessageParams(message: string): string[] {
	const names = new Set<string>();
	let i = 0;
	const skipSpace = () => {
		while (i < message.length && /\s/.test(message[i] ?? "")) i++;
	};
	const readWord = () => {
		const start = i;
		while (i < message.length && /[\w-]/.test(message[i] ?? "")) i++;
		return message.slice(start, i);
	};
	// Text until the closing `}` of the enclosing option (or the end).
	const text = (): void => {
		while (i < message.length) {
			const c = message[i];
			if (c === "'") {
				// ICU quoting: '{' is a literal brace.
				const end = message.indexOf("'", i + 1);
				i = end === -1 ? message.length : end + 1;
			} else if (c === "{") {
				i++;
				argument();
			} else if (c === "}") {
				return;
			} else {
				i++;
			}
		}
	};
	// After `{`: name [, type [, options]] `}`.
	const argument = (): void => {
		skipSpace();
		const name = readWord();
		if (name) names.add(name);
		skipSpace();
		if (message[i] === "}") {
			i++;
			return;
		}
		if (message[i] !== ",") return;
		i++;
		skipSpace();
		const type = readWord();
		skipSpace();
		if (message[i] === ",") i++;
		if (type === "select" || type === "plural" || type === "selectordinal") {
			// Options: `key {text}` pairs until the closing `}`.
			while (i < message.length) {
				skipSpace();
				if (message[i] === "}") {
					i++;
					return;
				}
				while (i < message.length && !/[\s{}]/.test(message[i] ?? "")) i++;
				skipSpace();
				if (message[i] === "{") {
					i++;
					text();
					i++;
				}
			}
			return;
		}
		// number/date/time with a style: skip to the closing brace.
		let depth = 1;
		while (i < message.length && depth > 0) {
			if (message[i] === "{") depth++;
			else if (message[i] === "}") depth--;
			i++;
		}
	};
	text();
	return [...names];
}

/** The parameters `message` needs that `values` does not have. */
export function missingSentenceParams(
	message: string,
	values: Record<string, unknown>,
): string[] {
	return icuMessageParams(message).filter((name) => values[name] === undefined);
}
