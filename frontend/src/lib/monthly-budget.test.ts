import { expect, test } from "bun:test";
import { type MonthlyBudgetInput, validateMonthlyBudget } from "./monthly-budget";

const input: MonthlyBudgetInput & { amount: number } = {
	amount: 8500,
	currency: "BRL",
	endMonth: null,
	matchTitle: null,
	name: "Faturas",
	source: "STATEMENTS",
	startMonth: "2026-10",
	storeName: null,
	tag: null,
};

test("clearing a name preserves an empty value for every planning source", () => {
	for (const source of ["STATEMENTS", "CUSTOM", "RESERVE", "UNCATEGORIZED", "TAG", "STORE"] as const) {
		for (const name of ["", "   "]) {
			const storeName = source === "STORE" ? "Loja" : null;
			const data = { ...input, name, source, storeName, tag: source === "TAG" ? "tag" : null };
			expect(validateMonthlyBudget(data)).toEqual({ ...data, name: "" });
		}
	}
});

test("monthly plans require non-negative amounts and calendar months", () => {
	for (const amount of [-1, Number.NaN, Number.POSITIVE_INFINITY])
		expect(() => validateMonthlyBudget({ ...input, amount })).toThrow();
	for (const startMonth of ["2026-00", "2026-13", "26-10", "2026-10-01"])
		expect(() => validateMonthlyBudget({ ...input, startMonth })).toThrow();
	expect(() => validateMonthlyBudget({ ...input, endMonth: "2026-09" })).toThrow();
	expect(validateMonthlyBudget({ ...input, endMonth: "2026-10" })).toEqual({
		...input,
		endMonth: "2026-10",
	});
});

test("tag-based plans require a tag and non-tag plans remove stale references", () => {
	expect(() => validateMonthlyBudget({ ...input, source: "TAG" })).toThrow();
	expect(validateMonthlyBudget({ ...input, name: " Faturas ", tag: "old-tag" })).toEqual(input);
});

test("uncategorized expenses remain distinct from savings without requiring tags", () => {
	const expense = validateMonthlyBudget({
		...input,
		name: "Academia",
		parentBudgetId: "ian-card",
		source: "CUSTOM",
	});
	const savings = validateMonthlyBudget({ ...input, name: "Poupança", source: "RESERVE" });
	expect(expense).toMatchObject({
		name: "Academia",
		parentBudgetId: "ian-card",
		source: "CUSTOM",
		tag: null,
	});
	expect(savings).toMatchObject({ source: "RESERVE", tag: null });
});

test("every source accepts absent, null and zero amounts for plans that only group others", () => {
	for (const source of ["STATEMENTS", "CUSTOM", "RESERVE", "UNCATEGORIZED", "TAG", "STORE"] as const)
		for (const amount of [undefined, null, 0])
			expect(
				validateMonthlyBudget({ ...input, amount, source, storeName: "Loja", tag: "tag" }).amount,
			).toBe(0);
});
