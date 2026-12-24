import { expect, test } from "bun:test";
import { dailyForecast } from "./daily-forecast";
import {
	hasBudgetConflict,
	type MonthlyBudget,
	monthlyBudgetForecasts,
	monthlyBudgetMovements,
	monthlyBudgetSummary,
	sameBudgetPlan,
	validateBudgetHierarchy,
} from "./monthly-budget";

const invoice: MonthlyBudget = {
	amount: 8500,
	currency: "BRL",
	endMonth: null,
	id: "invoice",
	name: "Faturas",
	source: "STATEMENTS",
	startMonth: "2026-01",
	tag: null,
};
const expense = (id: string, amount: number, date = "2026-10-10") => ({
	amount,
	cardPayment: true,
	currency: "BRL",
	date,
	id,
	type: "EXPENSE",
});

test("invoice envelope adds only the gap after actual payments and outstanding commitments", () => {
	const commitments = [expense("paid", 2000), expense("outstanding", 4000, "2026-10-20")];
	const summary = monthlyBudgetSummary({ budgets: [invoice], commitments, month: "2026-10" });
	expect(summary.items[0]).toMatchObject({
		additionalAmount: 2500,
		knownAmount: 6000,
		projectedAmount: 8500,
	});
	const remaining = monthlyBudgetMovements({
		budgets: [invoice],
		commitments,
		from: "2026-10-12",
		through: "2026-10-31",
	});
	expect(remaining[0]).toMatchObject({ amount: 2500, cardPayment: true, date: "2026-10-31" });
	const forecast = dailyForecast({
		accounts: [{ balance: 10000, currency: "BRL", id: "cash", type: "CHECKING" }],
		from: "2026-10-12",
		movements: [expense("outstanding", 4000, "2026-10-20"), ...remaining].map(row => ({
			...row,
			type: "EXPENSE",
		})),
		through: "2026-10-31",
	});
	expect(forecast.at(-1)?.totalBalance).toBe(3500);
});
test("overspending wins and duplicate commitments do not inflate known spending", () => {
	const row = expense("payment", 9000);
	expect(
		monthlyBudgetSummary({ budgets: [invoice], commitments: [row, row], month: "2026-10" }).items[0],
	).toMatchObject({ additionalAmount: 0, knownAmount: 9000, projectedAmount: 9000 });
});
test("tag expenses exclude card payments and transfers; custom envelope has no automatic matching", () => {
	const tag: MonthlyBudget = { ...invoice, amount: 1000, id: "tag", source: "TAG", tag: "bills" };
	const rows = [
		{ ...expense("rent", 600), cardPayment: false, tags: ["bills"] },
		{ ...expense("card", 400), tags: ["bills"] },
		{ ...expense("transfer", 300), cardPayment: false, tags: ["bills"], type: "TRANSFER" },
	];
	const summary = monthlyBudgetSummary({
		budgets: [tag, invoice, { ...tag, id: "custom", source: "CUSTOM" }],
		commitments: rows,
		month: "2026-10",
	});
	expect(summary.items.map(row => row.knownAmount)).toEqual([600, 400, 0]);
});
test("months respect activation and never charge budget before month end or closed months", () => {
	const budget = { ...invoice, endMonth: "2026-03", startMonth: "2026-02" };
	expect(
		monthlyBudgetMovements({
			budgets: [budget],
			commitments: [],
			from: "2026-01-01",
			through: "2026-04-30",
		}).map(row => row.date),
	).toEqual(["2026-02-28", "2026-03-31"]);
	expect(
		monthlyBudgetMovements({
			budgets: [budget],
			commitments: [],
			from: "2026-02-01",
			through: "2026-02-27",
		}),
	).toEqual([]);
});
test("foreign known expenses use dated conversion into native budget currency", () => {
	const dates: string[] = [];
	const summary = monthlyBudgetSummary({
		budgets: [invoice],
		commitments: [{ ...expense("foreign", 1000), currency: "USD" }],
		convert: (amount, _source, _target, date) => {
			dates.push(date);
			return amount * 5;
		},
		month: "2026-10",
	});
	expect(summary.items[0]?.additionalAmount).toBe(3500);
	expect(dates).toEqual(["2026-10-10"]);
	expect(() =>
		monthlyBudgetSummary({
			budgets: [invoice],
			commitments: [{ ...expense("foreign", 1000), currency: "USD" }],
			month: "2026-10",
		}),
	).toThrow();
});

test("expenses shared by planned tags consume cash only once, preserving cents", () => {
	const a: MonthlyBudget = { ...invoice, amount: 1000, id: "a", source: "TAG", tag: "a" };
	const b: MonthlyBudget = { ...a, id: "b", tag: "b" };
	const commitments = [{ ...expense("shared", 600.01), cardPayment: false, tags: ["a", "b"] }];
	const summary = monthlyBudgetSummary({ budgets: [b, a], commitments, month: "2026-10" });
	expect(summary.items.map(row => row.knownAmount)).toEqual([300, 300.01]);
	expect(summary.items.reduce((total, row) => total + row.knownAmount + row.additionalAmount, 0)).toBe(
		2000,
	);
	const movements = monthlyBudgetMovements({
		budgets: [a, b],
		commitments,
		from: "2026-10-11",
		through: "2026-10-31",
	});
	expect(Math.round((600.01 + movements.reduce((total, row) => total + row.amount, 0)) * 100)).toBe(200000);
});

test("monthly adjustment replaces default only in its month and preserves commitment floor", () => {
	const adjustment = {
		...invoice,
		amount: 7000,
		endMonth: "2026-10",
		id: "october",
		startMonth: "2026-10",
	};
	const budgets = [invoice, adjustment];
	const summary = monthlyBudgetSummary({
		budgets,
		commitments: [expense("known", 6000)],
		month: "2026-10",
	});
	expect(summary.items).toHaveLength(1);
	expect(summary.items[0]).toMatchObject({
		additionalAmount: 1000,
		id: "october",
		plannedAmount: 7000,
		projectedAmount: 7000,
	});
	expect(
		monthlyBudgetSummary({ budgets, commitments: [expense("over", 9000)], month: "2026-10" }).items[0]
			?.projectedAmount,
	).toBe(9000);
	expect(monthlyBudgetSummary({ budgets, commitments: [], month: "2026-09" }).items[0]?.plannedAmount).toBe(
		8500,
	);
	expect(monthlyBudgetSummary({ budgets, commitments: [], month: "2026-11" }).items[0]?.plannedAmount).toBe(
		8500,
	);
	expect(
		monthlyBudgetSummary({ budgets: [invoice], commitments: [], month: "2026-10" }).items[0]
			?.plannedAmount,
	).toBe(8500);
	expect(
		monthlyBudgetMovements({ budgets, commitments: [], from: "2026-09-01", through: "2026-11-30" }).map(
			row => row.amount,
		),
	).toEqual([8500, 7000, 8500]);
});

const parent: MonthlyBudget = { ...invoice, amount: 3000 };
const market: MonthlyBudget = {
	...invoice,
	amount: 500,
	id: "market",
	name: "Mercado",
	parentBudgetId: parent.id,
	source: "TAG",
	tag: "market",
};
test("nested categories reserve only the parent envelope", () => {
	const movements = monthlyBudgetMovements({
		budgets: [parent, market],
		commitments: [],
		from: "2026-10-01",
		through: "2026-10-31",
	});
	expect(movements.map(row => row.amount)).toEqual([3000]);
});
test("nested excess increases the parent and known payments consume its reserve", () => {
	const budgets = [parent, { ...market, amount: 3500 }];
	const commitments = [expense("payment", 2000)];
	const summary = monthlyBudgetSummary({ budgets, commitments, month: "2026-10" });
	expect(summary.items[0]).toMatchObject({
		additionalAmount: 1500,
		knownAmount: 2000,
		projectedAmount: 3500,
	});
	expect(
		monthlyBudgetMovements({ budgets, commitments, from: "2026-10-01", through: "2026-10-31" }).map(
			row => row.amount,
		),
	).toEqual([1500]);
});
test("multiple children and deeper nesting preserve aggregate envelope", () => {
	const budgets = [
		parent,
		{ ...market, amount: 2000 },
		{ ...market, amount: 1500, id: "other", tag: "other" },
		{ ...market, amount: 1000, id: "deep", parentBudgetId: market.id, tag: "deep" },
	];
	expect(
		monthlyBudgetMovements({ budgets, commitments: [], from: "2026-10-01", through: "2026-10-31" }).map(
			row => row.amount,
		),
	).toEqual([3500]);
});
test("monthly overrides keep children inside the effective parent", () => {
	const override = { ...parent, amount: 4000, endMonth: "2026-10", id: "override", startMonth: "2026-10" };
	expect(
		monthlyBudgetMovements({
			budgets: [parent, market, override],
			commitments: [],
			from: "2026-10-01",
			through: "2026-10-31",
		}).map(row => row.amount),
	).toEqual([4000]);
});
test("child commitments roll up without adding a second reserve", () => {
	const commitments = [{ ...expense("market", 200), cardPayment: false, tags: ["market"] }];
	expect(
		monthlyBudgetMovements({
			budgets: [parent, market],
			commitments,
			from: "2026-10-01",
			through: "2026-10-31",
		}).map(row => row.amount),
	).toEqual([2800]);
});
test("hierarchy rejects cycles, missing parents, currencies and invalid validity", () => {
	expect(() =>
		validateBudgetHierarchy([parent, market], { ...parent, parentBudgetId: market.id }, parent.id),
	).toThrow("ciclo");
	expect(() => validateBudgetHierarchy([parent], { ...market, parentBudgetId: "missing" })).toThrow(
		"não encontrado",
	);
	expect(() => validateBudgetHierarchy([parent], { ...market, currency: "USD" })).toThrow("moeda");
	expect(() => validateBudgetHierarchy([{ ...parent, endMonth: "2026-10" }], market)).toThrow("Vigência");
});

test("shared tags across ancestor and child consume the commitment once", () => {
	const taggedParent = { ...parent, source: "TAG" as const, tag: "parent" };
	const commitments = [{ ...expense("shared", 100), cardPayment: false, tags: ["parent", "market"] }];
	expect(
		monthlyBudgetSummary({ budgets: [taggedParent, market], commitments, month: "2026-10" }).items[0]
			?.knownAmount,
	).toBe(100);
	expect(
		monthlyBudgetMovements({
			budgets: [taggedParent, market],
			commitments,
			from: "2026-10-01",
			through: "2026-10-31",
		}).map(row => row.amount),
	).toEqual([2900]);
});

test("duplicate categories preserve adjustments and unrestricted reserves", () => {
	for (const source of ["TAG", "STATEMENTS"] as const) {
		const plan = { ...invoice, source, tag: source === "TAG" ? "food" : null };
		expect(hasBudgetConflict([plan], { ...plan, name: "Other" })).toBe(false);
		expect(hasBudgetConflict([plan], plan, plan.id)).toBe(false);
		expect(hasBudgetConflict([plan], { ...plan, endMonth: "2026-10", startMonth: "2026-10" })).toBe(
			false,
		);
	}
	expect(hasBudgetConflict([{ ...invoice, source: "CUSTOM" }], { ...invoice, source: "CUSTOM" })).toBe(
		false,
	);
});

test("uncategorized expenses and savings keep separate named plans and monthly overrides", () => {
	const custom: MonthlyBudget = { ...invoice, amount: 100, id: "gym", name: "Academia", source: "CUSTOM" };
	const reserve: MonthlyBudget = { ...custom, id: "savings", source: "RESERVE" };
	expect(sameBudgetPlan(custom, reserve)).toBe(false);
	for (const plan of [custom, reserve]) {
		expect(sameBudgetPlan(plan, { ...plan, name: "Investimentos" })).toBe(false);
		const adjustment = {
			...plan,
			amount: 150,
			endMonth: "2026-10",
			id: `${plan.id}-adjustment`,
			startMonth: "2026-10",
		};
		const other = { ...plan, id: `${plan.id}-other`, name: "Outro plano" };
		const summary = monthlyBudgetSummary({
			budgets: [plan, adjustment, other],
			commitments: [],
			month: "2026-10",
		});
		expect(summary.items.map(row => row.id)).toEqual([adjustment.id, other.id]);
	}
	const summary = monthlyBudgetSummary({
		budgets: [custom, reserve],
		commitments: [expense("card", 50)],
		month: "2026-10",
	});
	expect(summary.items.map(row => row.projectedAmount)).toEqual([100, 100]);
	expect(summary.items.map(row => row.knownAmount)).toEqual([0, 0]);
});

test("title envelopes reconcile matching transfers and expenses without consuming income or other titles", () => {
	const budget: MonthlyBudget = { ...invoice, amount: 1000, name: "Cartão de Ian", source: "CUSTOM" };
	const transfer = { ...expense("transfer", 600), description: " cartão DE Ian ", type: "TRANSFER" };
	const commitments = [
		transfer,
		transfer,
		{ ...expense("expense", 100), description: "Cartão de Ian" },
		{ ...expense("income", 900), description: "Cartão de Ian", type: "INCOME" },
		{ ...expense("other", 900), description: "Cartão de Ian extra" },
		{ ...transfer, date: "2026-09-10", id: "outside" },
	];
	expect(monthlyBudgetSummary({ budgets: [budget], commitments, month: "2026-10" }).items[0]).toMatchObject(
		{ additionalAmount: 300, knownAmount: 700 },
	);
	expect(
		monthlyBudgetMovements({
			budgets: [budget],
			commitments,
			from: "2026-10-01",
			through: "2026-10-31",
		})[0]?.amount,
	).toBe(300);
	expect(
		monthlyBudgetSummary({
			budgets: [{ ...budget, name: "" }],
			commitments: [{ ...transfer, description: "" }],
			month: "2026-10",
		}).items[0]?.knownAmount,
	).toBe(0);
});

test("uncategorized plans stay independent of commitments and override only their own name", () => {
	const budget: MonthlyBudget = { ...invoice, id: "organization", name: "Contas", source: "UNCATEGORIZED" };
	const other = { ...budget, id: "other", name: "Outros" };
	const adjustment = {
		...budget,
		amount: 100,
		endMonth: "2026-10",
		id: "adjustment",
		startMonth: "2026-10",
	};
	const items = monthlyBudgetSummary({
		budgets: [budget, other, adjustment],
		commitments: [{ ...expense("expense", 200), description: "Contas" }],
		month: "2026-10",
	}).items;
	expect(items.map(row => row.id)).toEqual(["other", "adjustment"]);
	expect(items.every(row => row.knownAmount === 0)).toBe(true);
	expect(items.find(row => row.id === "adjustment")?.projectedAmount).toBe(100);
	expect(hasBudgetConflict([budget], other)).toBe(false);
	expect(hasBudgetConflict([adjustment], adjustment)).toBe(true);
});

test("a match title reconciles every description containing it, also in adjusted months", () => {
	const plan = {
		amount: 270,
		currency: "BRL",
		endMonth: null,
		id: "gyms",
		matchTitle: "Academia",
		name: "Academias",
		source: "CUSTOM" as const,
		startMonth: "2026-12",
		tag: null,
	};
	const row = (id: string, description: string, type = "EXPENSE") => ({
		amount: 100,
		currency: "BRL",
		date: "2027-01-05",
		description,
		id,
		type,
	});
	const commitments = [
		row("a", "Academia de Ícaro"),
		row("b", "  ACADEMIA de Ian ", "TRANSFER"),
		row("c", "Academia", "INCOME"),
		row("d", "Mercado"),
	];
	const known = (budgets: Parameters<typeof monthlyBudgetSummary>[0]["budgets"]) =>
		monthlyBudgetSummary({ budgets, commitments, month: "2027-01" }).items.map(item => item.knownAmount);

	expect(known([plan])).toEqual([200]);
	const { matchTitle: _, ...adjusted } = plan;
	expect(known([plan, { ...adjusted, endMonth: "2027-01", id: "january", startMonth: "2027-01" }])).toEqual(
		[200],
	);
});

test("store plans match cash expenses of their store, never card payments", () => {
	const market: MonthlyBudget = {
		...invoice,
		id: "market",
		source: "STORE",
		storeName: "Mercado São José",
	};
	const row = { amount: 40, currency: "BRL", date: "2026-10-10", type: "EXPENSE" };
	const summary = monthlyBudgetSummary({
		budgets: [market],
		commitments: [
			{ ...row, id: "a", storeName: " mercado  SÃO josé " },
			{ ...row, cardPayment: true, id: "b", storeName: "Mercado São José" },
			{ ...row, id: "c", storeName: "Outra loja" },
			{ ...row, id: "d", storeName: "Mercado São José", type: "INCOME" },
		],
		month: "2026-10",
	});
	expect(summary.items[0]?.knownAmount).toBe(40);
	expect(sameBudgetPlan(market, { ...market, storeName: "Outra loja" })).toBe(false);
});

test("recurring plans of a category count as one budget and each entry once", () => {
	const first: MonthlyBudget = { ...invoice, amount: 200, id: "a", source: "TAG", tag: "cards" };
	const second = { ...first, amount: 300, id: "b", name: "Other" };
	const summary = (budgets: MonthlyBudget[]) =>
		monthlyBudgetSummary({
			budgets,
			commitments: [{ ...expense("x", 250), cardPayment: false, tags: ["cards"] }],
			month: "2026-10",
		}).items;
	expect(summary([first, second])).toMatchObject([
		{ id: "a", knownAmount: 250, plannedAmount: 500, projectedAmount: 500 },
	]);
	const adjustment = { ...first, amount: 100, endMonth: "2026-10", id: "c", startMonth: "2026-10" };
	expect(summary([first, second, adjustment])).toMatchObject([{ id: "c", plannedAmount: 100 }]);
	expect(summary([first, { ...second, userId: "other" }])).toHaveLength(2);
	const root: MonthlyBudget = { ...invoice, amount: 1000, id: "root" };
	const grouped = summary([root, first, { ...second, parentBudgetId: "root" }]);
	expect(grouped.find(row => row.id === "a")?.parentBudgetId).toBe("root");
	expect(grouped.find(row => row.id === "root")?.projectedAmount).toBe(1000);
});

test("a group cannot contain itself, directly or through another group", () => {
	const first: MonthlyBudget = { ...invoice, id: "a", source: "TAG", tag: "cards" };
	const second = { ...first, id: "b" };
	expect(() => validateBudgetHierarchy([first], { ...second, parentBudgetId: "a" })).toThrow("agrupamento");
	const other: MonthlyBudget = { ...invoice, id: "o", parentBudgetId: "a" };
	expect(() => validateBudgetHierarchy([first, other], { ...second, parentBudgetId: "o" })).toThrow(
		"ciclo",
	);
});
test("a zero adjustment dismisses the rest of the month, also in the plans around it", () => {
	const tagged = (id: string, tag: string, amount: number, parentBudgetId?: string): MonthlyBudget => ({
		...invoice,
		amount,
		id,
		parentBudgetId,
		source: "TAG",
		tag,
	});
	const parent = tagged("home", "home", 3000);
	const child = tagged("market", "market", 500, "home");
	const dismissal = (row: MonthlyBudget): MonthlyBudget => ({
		...row,
		amount: 0,
		endMonth: "2026-10",
		id: `${row.id}-dismissed`,
		startMonth: "2026-10",
	});
	const commitments = [{ ...expense("market-run", 300), cardPayment: false, tags: ["market"] }];
	const reserved = (budgets: MonthlyBudget[], month = "2026-10") =>
		monthlyBudgetMovements({ budgets, commitments, from: `${month}-01`, through: `${month}-31` }).map(
			row => row.amount,
		);

	expect(reserved([parent, child, dismissal(child)])).toEqual([2500]);
	expect(reserved([parent, child, dismissal(parent)])).toEqual([]);
	expect(reserved([parent, child, dismissal(child)], "2026-12")).toEqual([3000]);
});
test("forecast rows list each plan's own remainder and add up to what the projection reserves", () => {
	const tagged = (id: string, amount: number, parentBudgetId?: string): MonthlyBudget => ({
		...invoice,
		amount,
		id,
		name: id,
		parentBudgetId,
		source: "TAG",
		tag: id,
	});
	const budgets = [tagged("group", 0), tagged("power", 200, "group"), tagged("water", 240, "group")];
	const rows = (
		commitments: Parameters<typeof monthlyBudgetSummary>[0]["commitments"],
		today = "2026-10-12",
	) =>
		monthlyBudgetForecasts({
			budgets,
			summary: monthlyBudgetSummary({ budgets, commitments, month: "2026-10" }),
			today,
		}).map(row => [row.budgetId, row.amount, row.date]);

	expect(rows([])).toEqual([
		["power", 200, "2026-10-31"],
		["water", 240, "2026-10-31"],
	]);
	expect(rows([{ ...expense("bill", 150), cardPayment: false, tags: ["power"] }])).toEqual([
		["power", 50, "2026-10-31"],
		["water", 240, "2026-10-31"],
	]);
	expect(rows([], "2026-10-31")).toEqual([]);
});
