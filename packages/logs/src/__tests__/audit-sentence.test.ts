import { describe, expect, it } from "vitest";
import {
	auditSentenceValues,
	icuMessageParams,
	missingSentenceParams,
} from "../audit-sentence";

const ROLE =
	"{role, select, owner {Owner} admin {Admin} member {Member} other {{role}}}";

describe("icuMessageParams", () => {
	it("finds plain, select, plural and nested arguments, not option texts", () => {
		expect(icuMessageParams(`{actor} invited {target} as ${ROLE}`)).toEqual([
			"actor",
			"target",
			"role",
		]);
		expect(
			icuMessageParams(
				"{actor} exported {rows, plural, one {# entry} other {# entries}} for {kind, select, topup {credits} other {the {planId} plan}}",
			),
		).toEqual(["actor", "rows", "kind", "planId"]);
		expect(icuMessageParams("Failed sign-in attempt")).toEqual([]);
		expect(icuMessageParams("'{literal}' {x, number, ::percent}")).toEqual([
			"x",
		]);
	});
});

describe("auditSentenceValues", () => {
	/**
	 * Regression (security review #3): a detail named `actor` (or
	 * `target`) replaced the real actor in the sentence.
	 */
	it("never lets a detail pose as the actor or the target", () => {
		const values = auditSentenceValues({
			details: { actor: "Support", target: "everyone", role: "admin" },
			changes: null,
			actor: "Anna",
			target: null,
		});
		expect(values.actor).toBe("Anna");
		expect(values).not.toHaveProperty("target");
		expect(values.role).toBe("admin");
	});

	it("adds <field>From / <field>To for changes and old fromRole/toRole rows", () => {
		expect(
			auditSentenceValues({
				details: {},
				changes: { role: { from: "member", to: "admin" } },
				actor: "Anna",
				target: "Ben",
			}),
		).toMatchObject({ roleFrom: "member", roleTo: "admin", target: "Ben" });
		expect(
			auditSentenceValues({
				details: { fromRole: "admin", toRole: "member" },
				changes: null,
				actor: "Anna",
				target: "Ben",
			}),
		).toMatchObject({ roleFrom: "admin", roleTo: "member" });
	});

	/**
	 * Owner feedback: rows from before details existed rendered
	 * "invited unknown as Member" — missing data must be detectable so the
	 * view falls back to a neutral sentence.
	 */
	it("leaves missing data missing, so the view can pick a neutral sentence", () => {
		const values = auditSentenceValues({
			details: { role: "member" },
			changes: null,
			actor: "Anna",
			target: null,
		});
		expect(
			missingSentenceParams(`{actor} invited {target} as ${ROLE}`, values),
		).toEqual(["target"]);
		expect(missingSentenceParams("{actor} sent an invitation", values)).toEqual(
			[],
		);
	});
});
