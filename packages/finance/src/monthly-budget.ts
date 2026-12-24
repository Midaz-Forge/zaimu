import { currencyScale, roundMoney, toMinorUnits } from "./money";

export interface MonthlyBudget {
	id: string;
	name: string;
	source: "TAG" | "STORE" | "STATEMENTS" | "CUSTOM" | "RESERVE" | "UNCATEGORIZED";
	tag: string | null;
	/** Title envelopes only: matches descriptions containing it, instead of equal to the name. */
	matchTitle?: string | null;
	storeName?: string | null;
	parentBudgetId?: string | null;
	amount: number;
	currency: string;
	startMonth: string;
	endMonth: string | null;
	ownerId?: string | null;
	userId?: string | null;
}
/** Single-month records override the recurring plan with the same origin and currency.
 * Title expenses and savings reserves use their name as their planning identity; unnamed title
 * expenses use their match title. */
export function sameBudgetPlan(
	a: Pick<MonthlyBudget, "source" | "tag" | "storeName" | "currency" | "name" | "matchTitle">,
	b: Pick<MonthlyBudget, "source" | "tag" | "storeName" | "currency" | "name" | "matchTitle">,
) {
	return (
		a.source === b.source &&
		a.tag === b.tag &&
		(a.storeName ?? null) === (b.storeName ?? null) &&
		a.currency === b.currency &&
		(!["CUSTOM", "RESERVE", "UNCATEGORIZED"].includes(a.source) || a.name === b.name) &&
		(a.source !== "CUSTOM" || Boolean(a.name) || (a.matchTitle ?? null) === (b.matchTitle ?? null))
	);
}
/** Plans of the same owner with the same key are one logical budget: their amounts add up and each entry
 * counts once. The records stay separate. */
export function budgetGroupKey(row: Omit<MonthlyBudget, "id">) {
	return JSON.stringify([row.ownerId ?? row.userId ?? null, planKey(row)]);
}
function planKey(row: Omit<MonthlyBudget, "id">) {
	return JSON.stringify([
		row.source,
		row.tag,
		row.storeName ?? null,
		row.currency,
		["CUSTOM", "RESERVE", "UNCATEGORIZED"].includes(row.source) ? row.name : null,
		row.source === "CUSTOM" ? (row.matchTitle ?? null) : null,
	]);
}
/** Groups in the order of their first member. */
export function groupBudgets<T extends MonthlyBudget>(rows: readonly T[]): T[][] {
	const groups = new Map<string, T[]>();
	for (const row of rows) {
		const key = budgetGroupKey(row);
		const group = groups.get(key);
		if (group) group.push(row);
		else groups.set(key, [row]);
	}
	return [...groups.values()];
}
/** One budget out of a group: the first member with the summed amount, inside the first parent a member has. */
export function mergeBudgetGroup<T extends MonthlyBudget>(group: readonly T[]): T {
	return group.length === 1
		? group[0]!
		: {
				...group[0]!,
				amount: group.reduce((sum, row) => sum + row.amount, 0),
				parentBudgetId: group.find(row => row.parentBudgetId)?.parentBudgetId ?? null,
			};
}
export function isMonthlyAdjustment(a: Pick<MonthlyBudget, "startMonth" | "endMonth">) {
	return a.startMonth === a.endMonth;
}
/** A zero value for one month dismisses what is left of the plan: only what was actually spent counts. */
export function isBudgetDismissal(row: Pick<MonthlyBudget, "amount" | "startMonth" | "endMonth">) {
	return row.amount === 0 && isMonthlyAdjustment(row);
}
export interface BudgetCommitment {
	description?: string;
	id?: string;
	amount: number;
	currency: string;
	date: string;
	tags?: readonly string[];
	storeName?: string | null;
	cardPayment?: boolean;
	type: string;
}
/** Store names compare the way the catalog keeps them unique. */
const storeKey = (name: string | null | undefined) =>
	name?.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("pt-BR") ?? "";
/** Title envelopes match cash expenses and transfers, never incoming money. */
export function matchesBudgetCommitment(budget: MonthlyBudget, row: BudgetCommitment) {
	if (budget.source === "CUSTOM") {
		if (row.type !== "EXPENSE" && row.type !== "TRANSFER") return false;
		const description = row.description?.trim().toLocaleLowerCase("pt-BR");
		if (!description) return false;
		const term = budget.matchTitle?.trim().toLocaleLowerCase("pt-BR");
		return term
			? description.includes(term)
			: description === budget.name.trim().toLocaleLowerCase("pt-BR");
	}
	if (row.type !== "EXPENSE") return false;
	if (budget.source === "STATEMENTS") return Boolean(row.cardPayment);
	if (row.cardPayment) return false;
	if (budget.source === "STORE") {
		const store = storeKey(budget.storeName);
		return Boolean(store) && storeKey(row.storeName) === store;
	}
	return budget.source === "TAG" && Boolean(row.tags?.includes(budget.tag ?? ""));
}
export interface MonthlyBudgetItem extends MonthlyBudget {
	plannedAmount: number;
	knownAmount: number;
	additionalAmount: number;
	projectedAmount: number;
}
export interface MonthlyBudgetSummary {
	month: string;
	items: MonthlyBudgetItem[];
}
/** Payments and outstanding invoices consume the same aggregate envelope. Card purchases
 * are not cash movements and must not be included again as tagged commitments. */
export function monthlyBudgetSummary(input: {
	budgets: readonly MonthlyBudget[];
	commitments: readonly BudgetCommitment[];
	month: string;
	convert?: (amount: number, source: string, target: string, date: string) => number;
}): MonthlyBudgetSummary {
	monthEnd(input.month);
	const commitments = input.commitments.filter(row => row.date.slice(0, 7) === input.month);
	const active = input.budgets.filter(
		row => row.startMonth <= input.month && (!row.endMonth || row.endMonth >= input.month),
	);
	const budgets = active
		.filter(
			row =>
				isMonthlyAdjustment(row) ||
				!active.some(other => isMonthlyAdjustment(other) && sameBudgetPlan(row, other)),
		)
		.map(row => {
			// An adjustment changes the value of one month; what the plan matches follows the default.
			const base = isMonthlyAdjustment(row)
				? active.find(other => !isMonthlyAdjustment(other) && sameBudgetPlan(row, other))
				: undefined;
			return base ? { ...row, matchTitle: base.matchTitle } : row;
		});
	const merged = groupBudgets(budgets).map(mergeBudgetGroup);
	// Planned value of each dismissed plan, which its parent stops reserving.
	const dismissed = new Map<string, number>();
	for (const row of budgets) {
		if (!isBudgetDismissal(row)) continue;
		const defaults = active.filter(other => !isMonthlyAdjustment(other) && sameBudgetPlan(row, other));
		if (defaults.length)
			dismissed.set(
				row.id,
				defaults.reduce((sum, other) => sum + other.amount, 0),
			);
	}
	const items = merged.map(budget => {
		const seen = new Set<string>();
		let knownAmount = 0;
		for (const row of commitments) {
			const matches = matchesBudgetCommitment(budget, row);
			if (!matches || (row.id && seen.has(row.id))) continue;
			if (row.id) seen.add(row.id);
			if (row.currency !== budget.currency && !input.convert)
				throw new Error("Budget consolidation requires currency conversion");
			const matching = merged
				.filter(other => matchesBudgetCommitment(other, row))
				.sort((a, b) => a.id.localeCompare(b.id));
			const cents = toMinorUnits(row.amount, row.currency);
			const share = Math.floor(cents / matching.length);
			const amount =
				(share +
					(matching.findIndex(other => other.id === budget.id) < cents % matching.length ? 1 : 0)) /
				currencyScale(row.currency);
			knownAmount +=
				row.currency === budget.currency
					? amount
					: input.convert!(amount, row.currency, budget.currency, row.date);
		}
		knownAmount = roundMoney(knownAmount, budget.currency);
		const plannedAmount = roundMoney(budget.amount, budget.currency);
		const additionalAmount = roundMoney(Math.max(0, plannedAmount - knownAmount), budget.currency);
		return {
			...budget,
			additionalAmount,
			knownAmount,
			plannedAmount,
			projectedAmount: roundMoney(knownAmount + additionalAmount, budget.currency),
		};
	});
	return { items: consolidateBudgetHierarchy(items, input.budgets, dismissed), month: input.month };
}
/** What each plan still expects in the month, one row per plan: the reserve of a root is split among the plans
 * inside it, and whatever they do not take stays on the plan itself. */
export function monthlyBudgetRemainders(
	items: readonly MonthlyBudgetItem[],
	all: readonly MonthlyBudget[] = items,
) {
	const parents = new Map(items.map(row => [row.id, budgetParent(row, items, all)?.id]));
	const children = Map.groupBy(items, row => parents.get(row.id));
	const result: Array<MonthlyBudgetItem & { remainingAmount: number }> = [];
	const visit = (row: MonthlyBudgetItem, available: number) => {
		let left = available;
		for (const child of children.get(row.id) ?? []) {
			const share = Math.min(child.additionalAmount, left);
			left = roundMoney(left - share, row.currency);
			visit(child, share);
		}
		if (left > 0) result.push({ ...row, remainingAmount: left });
	};
	for (const row of children.get(undefined) ?? []) visit(row, row.additionalAmount);
	return result;
}
/** The month's remainders as forecast rows, dated on its last day, when still ahead of `today`. */
export function monthlyBudgetForecasts(input: {
	budgets: readonly MonthlyBudget[];
	summary: MonthlyBudgetSummary;
	today: string;
}) {
	const date = monthEnd(input.summary.month);
	if (date <= input.today) return [];
	return monthlyBudgetRemainders(input.summary.items, input.budgets).map(row => ({
		amount: row.remainingAmount,
		budgetId: row.id,
		currency: row.currency,
		date,
		name:
			row.name ||
			row.tag ||
			row.storeName ||
			row.matchTitle ||
			(row.source === "STATEMENTS" ? "Faturas" : "Sem nome"),
		ownerId: row.ownerId ?? row.userId ?? undefined,
	}));
}
export function monthlyBudgetMovements(input: {
	budgets: readonly MonthlyBudget[];
	commitments: readonly BudgetCommitment[];
	from: string;
	through: string;
	convert?: (amount: number, source: string, target: string, date: string) => number;
}) {
	const result: Array<BudgetCommitment & { budgetId: string }> = [];
	for (let month = input.from.slice(0, 7); month <= input.through.slice(0, 7); month = nextMonth(month)) {
		const date = monthEnd(month);
		if (date < input.from || date > input.through) continue;
		const items = monthlyBudgetSummary({ ...input, month }).items;
		for (const row of items)
			if (!budgetParent(row, items, input.budgets) && row.additionalAmount > 0)
				result.push({
					amount: row.additionalAmount,
					budgetId: row.id,
					cardPayment: row.source === "STATEMENTS",
					currency: row.currency,
					date,
					id: `budget:${row.id}:${month}`,
					type: "EXPENSE",
				});
	}
	return result;
}
export function monthEnd(month: string) {
	if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Invalid budget month");
	const [year, number] = month.split("-").map(Number);
	return new Date(Date.UTC(year!, number!, 0, 12)).toISOString().slice(0, 10);
}
function nextMonth(month: string) {
	const date = new Date(`${month}-01T12:00:00Z`);
	date.setUTCMonth(date.getUTCMonth() + 1);
	return date.toISOString().slice(0, 7);
}

/** Resolve monthly overrides before following the parent link. Inactive parents leave children independent. */
export function budgetParent<T extends MonthlyBudget>(
	row: MonthlyBudget,
	active: readonly T[],
	all: readonly MonthlyBudget[] = active,
): T | undefined {
	const original = all.find(candidate => candidate.id === row.parentBudgetId);
	return original
		? (active.find(candidate => candidate.id === original.id) ??
				active.find(candidate => sameBudgetPlan(candidate, original)))
		: undefined;
}
export function consolidateBudgetHierarchy(
	items: MonthlyBudgetItem[],
	all: readonly MonthlyBudget[] = items,
	dismissed: ReadonlyMap<string, number> = new Map(),
) {
	/** A dismissed plan takes the ones inside it along. */
	const isDismissed = (row: MonthlyBudgetItem) => {
		const seen = new Set<string>();
		for (
			let current: MonthlyBudgetItem | undefined = row;
			current && !seen.has(current.id);
			current = budgetParent(current, items, all)
		) {
			if (dismissed.has(current.id)) return true;
			seen.add(current.id);
		}
		return false;
	};
	/** What each plan no longer reserves because of dismissals in or inside it. */
	const released = new Map<string, number>();
	const visiting = new Set<string>();
	const done = new Set<string>();
	const visit = (row: MonthlyBudgetItem) => {
		if (done.has(row.id)) return;
		if (visiting.has(row.id)) throw new Error("Categorias de orçamento não podem formar um ciclo.");
		visiting.add(row.id);
		const children = items.filter(child => budgetParent(child, items, all)?.id === row.id);
		for (const child of children) visit(child);
		const known = children.reduce((sum, child) => sum + child.knownAmount, 0);
		const projected = children.reduce((sum, child) => sum + child.projectedAmount, 0);
		row.knownAmount = roundMoney(row.knownAmount + known, row.currency);
		const closed = isDismissed(row);
		const inside = children.reduce((sum, child) => sum + (released.get(child.id) ?? 0), 0);
		row.projectedAmount = roundMoney(
			Math.max(closed ? 0 : row.plannedAmount - inside, row.knownAmount, projected),
			row.currency,
		);
		const reserved = closed ? (dismissed.get(row.id) ?? row.plannedAmount) : row.plannedAmount;
		if (closed || inside) released.set(row.id, Math.max(0, reserved - row.projectedAmount));
		row.additionalAmount = roundMoney(Math.max(0, row.projectedAmount - row.knownAmount), row.currency);
		visiting.delete(row.id);
		done.add(row.id);
	};
	for (const row of items) visit(row);
	return items;
}
export function validateBudgetHierarchy(
	budgets: readonly MonthlyBudget[],
	input: Omit<MonthlyBudget, "id">,
	id?: string,
) {
	const next = [...budgets.filter(row => row.id !== id), { ...input, id: id ?? "new-budget" }];
	const byId = new Map(next.map(row => [row.id, row]));
	// A group is contained as a whole, so cycles are looked for between groups, not single records.
	const parentsByPlan = new Map<string, MonthlyBudget[]>();
	for (const row of next) {
		const parent = byId.get(row.parentBudgetId ?? "");
		if (!parent) continue;
		const key = planKey(row);
		parentsByPlan.set(key, [...(parentsByPlan.get(key) ?? []), parent]);
	}
	for (const row of next) {
		if (!row.parentBudgetId) continue;
		const parent = byId.get(row.parentBudgetId);
		if (!parent) throw new Error("Orçamento principal não encontrado.");
		if (isMonthlyAdjustment(parent)) throw new Error("Selecione um orçamento padrão como principal.");
		if (parent.currency !== row.currency)
			throw new Error("Subcategoria deve usar a moeda do orçamento principal.");
		if (
			parent.startMonth > row.startMonth ||
			(parent.endMonth && (!row.endMonth || parent.endMonth < row.endMonth))
		)
			throw new Error("Vigência da subcategoria deve estar dentro da vigência do orçamento principal.");
		const own = planKey(row);
		if (parent.id !== row.id && planKey(parent) === own)
			throw new Error("Um orçamento não pode ficar dentro de outro do mesmo agrupamento.");
		const seen = new Set<string>();
		const pending = [parent];
		while (pending.length) {
			const key = planKey(pending.pop()!);
			if (key === own) throw new Error("Categorias de orçamento não podem formar um ciclo.");
			if (seen.has(key)) continue;
			seen.add(key);
			pending.push(...(parentsByPlan.get(key) ?? []));
		}
	}
}

/** Recurring plans of a category add up; only a month takes a single value of its own. Title plans are exempt. */
export function hasBudgetConflict(
	budgets: readonly MonthlyBudget[],
	input: Omit<MonthlyBudget, "id">,
	id?: string,
) {
	return (
		input.source !== "CUSTOM" &&
		isMonthlyAdjustment(input) &&
		budgets.some(
			budget =>
				budget.id !== id &&
				sameBudgetPlan(budget, input) &&
				isMonthlyAdjustment(budget) &&
				budget.startMonth === input.startMonth,
		)
	);
}
