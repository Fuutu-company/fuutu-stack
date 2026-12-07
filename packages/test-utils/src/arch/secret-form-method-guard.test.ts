import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A `<form>` that carries a secret posts, never GETs: before hydration a native submit
 * would put the password in the URL (address bar, history, logs, `Referer`).
 */

const REPO_ROOT = join(import.meta.dirname, "../../../../");
const SAAS_SRC = join(REPO_ROOT, "apps/saas/src");
const AUTH_COMPONENTS = join(SAAS_SRC, "modules/auth/components");

const SECRET_FIELD =
	/type=["']password["']|autoComplete=["'](?:current-password|new-password|one-time-code)["']|<InputOTP\b/;

function sources(dir: string, out: string[] = []): string[] {
	for (const name of readdirSync(dir)) {
		const full = join(dir, name);
		if (statSync(full).isDirectory()) sources(full, out);
		else if (/\.tsx$/.test(name) && !/\.test\.tsx$/.test(name)) out.push(full);
	}
	return out;
}

/** Attribute values in braces may contain `>` (arrow functions): the tag ends at the first `>` outside braces. */
function formOpeningTags(source: string): string[] {
	const tags: string[] = [];
	const start = /<form\b/g;
	for (let match = start.exec(source); match; match = start.exec(source)) {
		let depth = 0;
		let i = match.index + "<form".length;
		for (; i < source.length; i++) {
			const ch = source[i];
			if (ch === "{") depth++;
			else if (ch === "}") depth--;
			else if (ch === ">" && depth === 0) break;
		}
		tags.push(source.slice(match.index, i + 1));
	}
	return tags;
}

const postsBody = (tag: string) => /\bmethod=["']post["']/i.test(tag);

describe("formOpeningTags", () => {
	it("reads a multi-line tag with an arrow function attribute", () => {
		expect(
			formOpeningTags(
				'<div><form\n  onSubmit={(e) => submit(e)}\n  method="post"\n>\n<input /></form></div>',
			),
		).toEqual(['<form\n  onSubmit={(e) => submit(e)}\n  method="post"\n>']);
	});

	it("tells a GET form from a POST form", () => {
		const [get, post] = formOpeningTags(
			'<form onSubmit={a}></form><form method="post" onSubmit={b}></form>',
		);
		expect(postsBody(get ?? "")).toBe(false);
		expect(postsBody(post ?? "")).toBe(true);
	});
});

describe('forms with a secret use method="post" (no credential in the URL before hydration)', () => {
	const files = sources(SAAS_SRC).filter((file) => {
		const source = readFileSync(file, "utf8");
		return (
			/<form\b/.test(source) &&
			(file.startsWith(AUTH_COMPONENTS) || SECRET_FIELD.test(source))
		);
	});

	it("finds the credential forms (sign-in, sign-up, password, 2FA)", () => {
		const found = files.map((file) => relative(SAAS_SRC, file));
		expect(found).toEqual(
			expect.arrayContaining([
				"modules/auth/components/auth-sign-in.tsx",
				"modules/auth/components/auth-sign-up.tsx",
				"modules/auth/components/auth-forgot-password.tsx",
				"modules/auth/components/auth-reset-password.tsx",
				"modules/auth/components/auth-two-factor.tsx",
				"modules/app/settings/components/change-password-form.tsx",
				"modules/app/settings/components/two-factor-block.tsx",
			]),
		);
	});

	for (const file of files) {
		it(relative(REPO_ROOT, file), () => {
			const getForms = formOpeningTags(readFileSync(file, "utf8")).filter(
				(tag) => !postsBody(tag),
			);
			expect(
				getForms,
				'Add method="post" to these forms: before hydration the browser submits them natively, and a GET puts the password into the URL.',
			).toEqual([]);
		});
	}
});
