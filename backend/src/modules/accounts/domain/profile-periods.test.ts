import { describe, expect, test } from "bun:test";
import {
	firstProfileDifference,
	orderedProfilePeriods,
	PROFILE_FROM_BEGINNING_DATE,
	profilePeriodChanges,
} from "./profile-periods";

describe("profile periods", () => {
	test("returns to the default after each period and chains contiguous ones", () => {
		const periods = orderedProfilePeriods([
			{ endDate: null, profileId: "c", startDate: "2026-06-01" },
			{ endDate: "2026-03-31", profileId: "b", startDate: "2026-03-01" },
			{ endDate: "2026-02-28", profileId: "a", startDate: "2026-02-01" },
		]);
		expect(profilePeriodChanges(periods, "default")).toEqual([
			{ date: "2026-02-01", profileId: "a" },
			{ date: "2026-03-01", profileId: "b" },
			{ date: "2026-04-01", profileId: "default" },
			{ date: "2026-06-01", profileId: "c" },
		]);
	});
	test("a period without a start date covers from the beginning of history", () => {
		const periods = orderedProfilePeriods([
			{ endDate: null, profileId: "b", startDate: "2026-03-05" },
			{ endDate: "2026-02-28", profileId: "a", startDate: null },
		]);
		expect(periods.map(period => period.profileId)).toEqual(["a", "b"]);
		expect(profilePeriodChanges(periods, "default")).toEqual([
			{ date: PROFILE_FROM_BEGINNING_DATE, profileId: "a" },
			{ date: "2026-03-01", profileId: "default" },
			{ date: "2026-03-05", profileId: "b" },
		]);
	});
	test("rejects overlapping and inverted periods", () => {
		expect(() =>
			orderedProfilePeriods([
				{ profileId: "a", startDate: "2026-01-01" },
				{ profileId: "b", startDate: "2026-02-01" },
			]),
		).toThrow("sobrepor");
		expect(() =>
			orderedProfilePeriods([{ endDate: "2026-01-01", profileId: "a", startDate: "2026-01-02" }]),
		).toThrow("anterior ao início");
		expect(() => orderedProfilePeriods([{ profileId: "a" }, { profileId: "b" }])).toThrow("sobrepor");
		expect(() =>
			orderedProfilePeriods([
				{ endDate: "2026-03-01", profileId: "a" },
				{ profileId: "b", startDate: "2026-03-01" },
			]),
		).toThrow("sobrepor");
	});
	test("finds the first changed day, including removals", () => {
		const base = [
			{ date: "2026-01-01", profileId: "a" },
			{ date: "2026-02-01", profileId: "default" },
		];
		expect(firstProfileDifference(base, base)).toBeNull();
		expect(firstProfileDifference(base, [])).toBe("2026-01-01");
		expect(firstProfileDifference(base, [...base, { date: "2026-03-01", profileId: "a" }])).toBe(
			"2026-03-01",
		);
	});
});
