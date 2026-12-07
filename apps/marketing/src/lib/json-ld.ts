// Escapes `<`, `>`, `&`, U+2028 and U+2029 so the payload cannot close the script tag.
const ESCAPES: Record<string, string> = {
	"<": "\\u003c",
	">": "\\u003e",
	"&": "\\u0026",
	"\u2028": "\\u2028",
	"\u2029": "\\u2029",
};

export function serializeJsonLd(data: unknown): string {
	return JSON.stringify(data).replace(
		/[<>&\u2028\u2029]/g,
		(char) => ESCAPES[char] ?? char,
	);
}
