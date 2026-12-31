import { expect, test } from "bun:test";
import { overrideLoanRules } from "./profile-rules";

test("changing one loan convention keeps the others the profile defined", () => {
	const rules = { loan: { dayCount: "ACTUAL_30" as const, quoteRounding: "TOTAL" as const } };
	expect(overrideLoanRules(rules, { workingDueDate: true }, false)).toEqual({
		loan: { dayCount: "ACTUAL_30", quoteRounding: "TOTAL", workingDueDate: true },
	});
	expect(overrideLoanRules(rules, { quoteRounding: undefined }, false)).toEqual({
		loan: { dayCount: "ACTUAL_30" },
	});
});
test("without a day count from either side the conventions stay unknown", () => {
	const rules = { loan: { dayCount: "ACTUAL_30" as const, workingDueDate: true } };
	expect(overrideLoanRules(rules, { dayCount: undefined }, false)).toBeNull();
	expect(overrideLoanRules(rules, { dayCount: undefined }, true)).toEqual({
		loan: { workingDueDate: true },
	});
});
