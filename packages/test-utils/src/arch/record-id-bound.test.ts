import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { RECORD_ID_MAX } from "../../../api/src/record-id";

/**
 * Guard test (owner review): API input never caps a stored record's id or
 * slug below `RECORD_ID_MAX`. Better Auth and Prisma set no length — the
 * admin detail of an organization with an 80-character id answered 400 and
 * loaded forever. Use `recordIdSchema` (`packages/api/src/record-id.ts`).
 */

const API = join(import.meta.dirname, "../../../api/src");

// A record id/slug field, or a shared `…IdSchema` / `…SlugSchema` constant.
const RECORD_FIELD =
	/\b(id|userId|organizationId|orgId|memberId|actorUserId|targetId|slug|confirmSlug|organizationSlug|\w*(?:Id|Slug)Schema\s*=)\s*:?\s*z\s*\.string\(\)([^,;\n]*?)\.max\((\d+)\)/g;

const sources = readdirSync(API, { recursive: true, withFileTypes: true })
	.filter(
		(entry) =>
			entry.isFile() &&
			entry.name.endsWith(".ts") &&
			!entry.parentPath.includes("__tests__"),
	)
	.map((entry) => join(entry.parentPath, entry.name));

describe("API input keeps stored record ids and slugs reachable", () => {
	it("finds the API sources", () => {
		expect(sources.length).toBeGreaterThan(50);
	});

	it(`no record id or slug field is capped below ${RECORD_ID_MAX}`, () => {
		const tooShort: string[] = [];
		for (const file of sources) {
			for (const match of readFileSync(file, "utf8").matchAll(RECORD_FIELD)) {
				if (Number(match[3]) < RECORD_ID_MAX) {
					tooShort.push(`${relative(API, file)}: ${match[0]}`);
				}
			}
		}
		expect(
			tooShort,
			"Use recordIdSchema (packages/api/src/record-id.ts) for stored ids and slugs.",
		).toEqual([]);
	});
});
