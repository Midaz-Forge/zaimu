import { expect, test } from "bun:test";
import { payrollRecurrences } from "./loan-payroll";

const income = { destinationFinancialAccountId: "account", isActive: true, movement: "INCOME" };

test("offers only incomes still running when the loan starts, plus the linked one", () => {
	const rows = [
		{ ...income, id: "open" },
		{ ...income, endDate: "2026-12-24", id: "ends-on-start" },
		{ ...income, endDate: "2026-12-23", id: "ended" },
		{ ...income, id: "paused", isActive: false },
		{ ...income, id: "expense", movement: "EXPENSE" },
		{ ...income, destinationFinancialAccountId: null, id: "no-account" },
		{ ...income, endDate: "2025-11-30", id: "linked" },
	];
	expect(payrollRecurrences(rows, "2026-12-24", "linked").map(row => row.id)).toEqual([
		"open",
		"ends-on-start",
		"linked",
	]);
});
