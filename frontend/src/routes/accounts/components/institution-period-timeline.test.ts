import { describe, expect, test } from "bun:test";
import { carvePeriods, defaultGaps, type TimelinePeriod } from "./institution-period-timeline";

const row = (key: string, startDate: string | null, endDate: string | null = null): TimelinePeriod => ({
	endDate,
	key,
	profileId: key,
	startDate,
});

describe("profile period timeline", () => {
	test("keeps default gaps before, between and after dated periods", () => {
		const gaps = defaultGaps([row("a", "2026-02-01", "2026-02-28"), row("b", "2026-04-01")]);
		expect(gaps.map(({ startDate, endDate }) => [startDate, endDate])).toEqual([
			[null, "2026-01-31"],
			["2026-03-01", "2026-03-31"],
		]);
	});
	test("a period without a start date removes the initial default gap", () => {
		const gaps = defaultGaps([row("a", null, "2026-02-28"), row("b", "2026-04-01")]);
		expect(gaps.map(({ startDate, endDate }) => [startDate, endDate])).toEqual([
			["2026-03-01", "2026-03-31"],
		]);
		expect(defaultGaps([row("a", null)])).toEqual([]);
	});
	test("a period from the beginning trims or removes the later periods it covers", () => {
		const kept = carvePeriods([row("a", null, null), row("b", "2026-02-01", "2026-03-31")], "a");
		expect(kept.map(period => period.key)).toEqual(["a"]);
		const trimmed = carvePeriods([row("a", null, "2026-01-31"), row("b", "2026-01-01")], "a");
		expect(trimmed.map(({ key, startDate, endDate }) => [key, startDate, endDate])).toEqual([
			["a", null, "2026-01-31"],
			["b", "2026-02-01", null],
		]);
	});
});
