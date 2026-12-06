import { describe, expect, it } from "vitest";
import {
	keepReviewLabel,
	labelTitle,
	reviewTagFromWindowName,
} from "../review-label";

describe("review tab label", () => {
	it("reads the tag `pnpm dev:session review` puts into window.name", () => {
		expect(reviewTagFromWindowName("fuutu-review:[1.2 Audit log]")).toBe(
			"[1.2 Audit log]",
		);
		expect(reviewTagFromWindowName("")).toBeNull();
		expect(reviewTagFromWindowName("other")).toBeNull();
		expect(reviewTagFromWindowName("fuutu-review:no brackets")).toBeNull();
		expect(
			reviewTagFromWindowName(`fuutu-review:[${"x".repeat(100)}]`),
		).toBeNull();
	});

	it("prefixes the title once and replaces an older tag", () => {
		expect(labelTitle("Dashboard", "[1 A]")).toBe("[1 A] Dashboard");
		expect(labelTitle("[1 A] Dashboard", "[1 A]")).toBe("[1 A] Dashboard");
		expect(labelTitle("[9 Old] Dashboard", "[1 A]")).toBe("[1 A] Dashboard");
		expect(labelTitle("", "[1 A]")).toBe("[1 A]");
	});

	it("labels the document after a full reload and keeps it on title changes", () => {
		const doc = { title: "Sign in" };
		let observed: (() => void) | null = null;
		const stop = keepReviewLabel({
			name: "fuutu-review:[2 Member]",
			document: doc,
			observe: (fix) => {
				observed = fix;
				return () => {};
			},
		});
		expect(doc.title).toBe("[2 Member] Sign in");
		doc.title = "Dashboard";
		(observed as (() => void) | null)?.();
		expect(doc.title).toBe("[2 Member] Dashboard");
		expect(typeof stop).toBe("function");
	});

	it("does nothing in a tab without the review marker", () => {
		const doc = { title: "Home" };
		expect(
			keepReviewLabel({
				name: "",
				document: doc,
				observe: () => () => {},
			}),
		).toBeNull();
		expect(doc.title).toBe("Home");
	});
});
