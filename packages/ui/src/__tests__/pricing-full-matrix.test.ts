import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PricingFull } from "../components/pricing/pricing-full";

function renderMatrix() {
	return renderToString(
		createElement(PricingFull, {
			tiers: [
				{
					id: "free",
					name: "Free",
					price: "$0",
					features: [],
					ctaLabel: "Start",
				},
				{ id: "pro", name: "Pro", price: "$9", features: [], ctaLabel: "Buy" },
			],
			featureMatrix: [
				{ id: "a", label: "Feature A", values: { free: true, pro: true } },
				{ id: "b", label: "Feature B", values: { free: false, pro: "10" } },
			],
			monthlyLabel: "Monthly",
			yearlyLabel: "Yearly",
		}),
	);
}

/** Class lists of every svg rendered inside a comparison-table value cell. */
function cellIconClasses(html: string): string[] {
	const cells = html.match(/<td class="[^"]*text-center[^"]*">[\s\S]*?<\/td>/g);
	return (cells ?? []).flatMap((cell) =>
		[...cell.matchAll(/<svg[^>]*class="([^"]*)"/g)].map((m) => m[1] ?? ""),
	);
}

describe("PricingFull comparison table", () => {
	it("centers every icon in its value cell (check and minus)", () => {
		const classes = cellIconClasses(renderMatrix());
		// 2 checks + 1 minus
		expect(classes).toHaveLength(3);
		for (const c of classes) expect(c.split(" ")).toContain("mx-auto");
	});
});
