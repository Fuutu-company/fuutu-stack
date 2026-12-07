import { describe, expect, it } from "vitest";
import { dayInputFromToday, isDayBefore, toDayInput } from "../day-input";

describe("toDayInput", () => {
	it("gives the local calendar day a date field holds", () => {
		expect(toDayInput(new Date(2026, 11, 5, 23, 59))).toBe("2026-12-05");
		expect(toDayInput(new Date(2027, 0, 9, 0, 0))).toBe("2027-01-09");
	});
});

describe("dayInputFromToday", () => {
	const lateEvening = new Date(2026, 11, 31, 23, 30);

	it("is today for 0 days", () => {
		expect(dayInputFromToday(0, lateEvening)).toBe("2026-12-31");
	});

	it("moves across month and year ends", () => {
		expect(dayInputFromToday(1, lateEvening)).toBe("2027-01-01");
		expect(dayInputFromToday(-31, lateEvening)).toBe("2026-11-30");
	});
});

describe("isDayBefore", () => {
	it("compares two calendar days", () => {
		expect(isDayBefore("2020-01-01", "2026-12-06")).toBe(true);
		expect(isDayBefore("2026-12-05", "2026-12-06")).toBe(true);
		expect(isDayBefore("2026-12-06", "2026-12-06")).toBe(false);
		expect(isDayBefore("2027-01-01", "2026-12-31")).toBe(false);
	});

	it("is false while either field is empty or incomplete", () => {
		expect(isDayBefore("", "2026-12-06")).toBe(false);
		expect(isDayBefore("2020-01-01", "")).toBe(false);
		expect(isDayBefore("2020-1-1", "2026-12-06")).toBe(false);
	});
});
