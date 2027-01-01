import { expect, test } from "bun:test";
import { installBusinessClock } from "@zaimu/finance/time-zone";
import { getDashboardComparison } from "./get-dashboard-comparison";
import type { loadDashboardData } from "./load-dashboard-data";

const today = new Date("2026-02-10T00:00:00");

test("comparison response contains only selected series with calendar quarter boundaries", async () => {
	let comparisonOnly: boolean | undefined;
	const load: typeof loadDashboardData = async (_userId, range, mode) => {
		comparisonOnly = mode;
		expect(range.balanceDates).toHaveLength(8);
		return {
			accounts: [],
			balanceRows: [],
			cards: [],
			debts: [],
			flows: [
				{ amount: 5100, date: new Date("2026-02-01T12:00:00"), recurring: true, type: "INCOME" },
				{ amount: 618.36, date: new Date("2026-02-01T12:00:00"), type: "INCOME", yieldIncome: true },
				{ amount: 200, date: new Date("2026-02-01T12:00:00"), type: "INCOME" },
			],
			forecastTransactions: [],
			linkedTransactions: [],
			loanPayments: [],
			projectedStatements: [],
			projectedYields: null,
			recurrences: [],
			recurring: [],
			salaries: [],
			statements: [],
			subscriptions: [],
		};
	};
	const result = await getDashboardComparison(
		"user",
		{ endDate: "2026-03-31", periodsAfter: 1, periodsBefore: 1, startDate: "2026-01-01" },
		today,
		load,
	);
	expect(comparisonOnly).toBe(true);
	expect(result).toHaveLength(3);
	expect(result.map(item => [item.startDate, item.endDate])).toEqual([
		["2025-10-01", "2025-12-31"],
		["2026-01-01", "2026-03-31"],
		["2026-04-01", "2026-06-30"],
	]);
	expect(Object.keys(result[1]!).sort()).toEqual([
		"accountBalance",
		"cardExpenses",
		"cryptoBalance",
		"endDate",
		"endingBalance",
		"expenses",
		"fixedIncomeBalance",
		"income",
		"initialBalance",
		"net",
		"recurringCardExpenses",
		"recurringExpenses",
		"recurringIncome",
		"savingsBalance",
		"startDate",
		"variableIncomeBalance",
	]);
});

test("budget comparison excludes yields but retains extra receipts", async () => {
	const load = (async () => ({
		accounts: [],
		balanceRows: [],
		cards: [],
		debts: [],
		flows: [
			{ amount: 5100, date: new Date("2026-02-01T12:00:00"), recurring: true, type: "INCOME" },
			{ amount: 618.36, date: new Date("2026-02-01T12:00:00"), type: "INCOME", yieldIncome: true },
			{ amount: 200, date: new Date("2026-02-01T12:00:00"), type: "INCOME" },
		],
		forecastTransactions: [],
		linkedTransactions: [],
		loanPayments: [],
		projectedStatements: [],
		projectedYields: null,
		recurrences: [],
		recurring: [],
		salaries: [],
		statements: [],
		subscriptions: [],
	})) as typeof loadDashboardData;
	const query = { endDate: "2026-02-28", periodsAfter: 0, periodsBefore: 0, startDate: "2026-02-01" };
	expect((await getDashboardComparison("user", query, today, load))[0]!.income).toBe(5918.36);
	const budget = (await getDashboardComparison("user", { ...query, excludeYields: true }, today, load))[0]!;
	expect(budget.income).toBe(5300);
	expect(budget.recurringIncome).toBe(5100);
});

test("an occurrence on the user's tomorrow stays forecast while the server is already on that day", async () => {
	// 22:03 on 31/12 in São Paulo: the salary of 01/01 is not booked yet, so it must be projected.
	const restore = installBusinessClock(() => new Date("2027-01-01T01:03:00.000Z"));
	try {
		const load = (async () => ({
			accounts: [],
			balanceRows: [],
			cards: [],
			debts: [],
			flows: [],
			forecastTransactions: [],
			linkedTransactions: [],
			loanPayments: [],
			projectedStatements: [],
			projectedYields: null,
			recurrences: [
				{
					amount: 1000,
					currency: "BRL",
					dayOfMonth: 1,
					destinationFinancialAccountId: "account",
					id: "salary",
					interval: 1,
					isActive: true,
					movement: "INCOME",
					name: "Salário",
					startDate: "2026-10-01",
					unit: "MONTH",
				},
			],
			recurring: [],
			salaries: [],
			statements: [],
			subscriptions: [],
		})) as unknown as typeof loadDashboardData;
		const january = async (day: string) =>
			(
				await getDashboardComparison(
					"user",
					{ endDate: "2027-01-31", periodsAfter: 0, periodsBefore: 0, startDate: "2027-01-01" },
					new Date(`${day}T00:00:00`),
					load,
				)
			)[0]!.income;
		expect(await january("2026-12-31")).toBe(1000);
		// On the day itself the occurrence belongs to the materialization, not to the forecast.
		expect(await january("2027-01-01")).toBe(0);
	} finally {
		restore();
	}
});
